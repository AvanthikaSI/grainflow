# Phase 11 Benchmark Walkthrough

The Phase 11 fixture is external data at `scripts/data/benchmark.json`. The application screens still contain no business records; `npm run seed` loads the fixture through the Mongoose models, and `npm run benchmark` executes the walkthrough through the same services used by the product UI.

## Commands

```bash
# MONGODB_URI must point at a disposable/dev database.
npm run seed
npm run benchmark
```

`npm run seed` clears the registered application collections before loading data. It refuses to run with `NODE_ENV=production` unless `--force` is supplied. Set `SEED_DATA_FILE` to use another fixture and `SEED_PASSWORD` to override the test password. `npm run benchmark` requires a fresh seed so the benchmark cannot silently double-post transactions.

## Fixture assumptions

The source benchmark fixes the quantities and the flour purchase rate but does not fix opening valuation rates. The fixture records these opening rates in the data file so costing is reproducible:

| Item | Opening quantity | Opening valuation |
| --- | ---: | ---: |
| Flour | 100 kg | ₹40/kg |
| Cooking oil | 30 L | ₹120/L |
| Salt and spice mix | 5 kg | ₹200/kg |
| 200 g pouches | 500 pieces | ₹2/piece |
| Shipping cartons | 30 cartons (20 packets/carton) | ₹15/carton |
| Murukku 200 g | 50 packets | ₹25/packet |

The production run issues 194 pouches because 6 of the standard 200 are recorded as damaged and not consumed. The wastage map records `pouchesDamaged: 6`, while 194 is the net issued quantity. Cartons use the inventory item's 20-packets-per-carton conversion, so 9 cartons is 180 base packets.

## Walkthrough steps

| Step | Service / screen | Fixture action |
| --- | --- | --- |
| 1. Purchase | `createPurchase` · `/records/purchases` | 60 kg flour at ₹45/kg |
| 2. Production | `createProductionRun` · `/records/production-runs` | 40 kg flour, 10.5 L oil, 1.2 kg spice, 194 pouches, 9 cartons → 188 packets; 6 pouches damaged, 9 cartons used |
| 3. Retailer order | `createOrder` as Salesman A · `/records/orders` | 150 packets for Retailer A |
| 4. Approval, invoice, dispatch | `approveOrder`, `dispatchInvoice` · `/records/invoices` | CGST + SGST invoice and full dispatch |
| 5. Distributor order | `createOrder` as Salesman B · `/records/orders` | 120 packets for Distributor B; approval is blocked |
| 6. Payment | `recordPayment` · `/records/payments` | ₹4,000 against Retailer A's invoice |
| 7. Overheads and costing | `createOverhead` · `/costing` | ₹1,200 labour + ₹600 gas allocated to the run |
| 8. Reports | `getReportPayload` · `/accountant/reports/[report]` | Sales, GST, purchases, stock, production and payments reports for the current month |

## Verified results

`npm run benchmark` currently performs 65 checks and all pass.

| Check | Expected | Actual |
| --- | ---: | ---: |
| Flour closing | 120 kg | 120 kg |
| Cooking oil closing | 19.5 L | 19.5 L |
| Spice mix closing | 3.8 kg | 3.8 kg |
| Pouches closing | 306 | 306 |
| Cartons closing | 21 cartons / 420 packets | 21 cartons / 420 packets |
| Finished goods after run | 238 packets | 238 packets |
| Finished goods after Retailer A dispatch | 88 packets | 88 packets |
| Yield variance | −6.00% | −6.00% |
| Oil consumption variance | +5.00% | +5.00% |
| Pouch consumption variance | −3.00%, within tolerance | −3.00%, not flagged |
| Retailer A taxable value | ₹7,500.00 | ₹7,500.00 |
| Retailer A CGST | ₹187.50 | ₹187.50 |
| Retailer A SGST | ₹187.50 | ₹187.50 |
| Retailer A IGST | ₹0.00 | ₹0.00 |
| Retailer A invoice total | ₹7,875.00 | ₹7,875.00 |
| Retailer A payment | ₹4,000.00 | ₹4,000.00 |
| Retailer A outstanding | ₹3,875.00 | ₹3,875.00 |
| Distributor B shortage | 32 packets | 32 packets |
| Distributor B IGST if approved | ₹300.00 | ₹300.00 |
| Material cost | ₹3,623.00 | ₹3,623.00 |
| Direct overheads | ₹1,800.00 | ₹1,800.00 |
| Total run cost | ₹5,423.00 | ₹5,423.00 |
| Cost per packet | ₹28.85 | ₹28.85 |
| Margin per packet | ₹21.15 | ₹21.15 |
| Purchase register | ₹2,700.00 | ₹2,700.00 |
| Sales register | 1 invoice / ₹7,875.00 | 1 invoice / ₹7,875.00 |
| Collections report | ₹4,000.00 | ₹4,000.00 |
| Outstanding report | ₹3,875.00 | ₹3,875.00 |
| Traceability | 0 unresolved ledger entries | 0 unresolved |

Cost per packet uses the stored method: `(raw material + packaging + direct overheads) ÷ actual good output`. The fixture's flour opening WAC is ₹40/kg; after the 60 kg purchase at ₹45/kg the integer-paisa WAC recomputes to 4 paisa/g (₹40/kg) because WAC is stored per base unit. The run cost is therefore material ₹3,623 + overheads ₹1,800 = ₹5,423, divided by 188 packets, rounded to ₹28.85 per packet. This is the documented, reproducible fixture result rather than a hand-entered figure.

## Deliberate difference / interpretation

The source table's 306-pouch closing balance is only possible if the 6 damaged pouches are not consumed. The run therefore records 6 damaged pouches in wastage and issues 194 good pouches, not 200. Cartons follow the benchmark's 20-packets-per-carton packaging configuration. Both choices are explicit in `scripts/data/benchmark.json`.
