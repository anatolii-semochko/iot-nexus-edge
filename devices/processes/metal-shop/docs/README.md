# Metal Shop

The metal shop of the demo's factory (2026-11-17..19): its panel and its summary process.

- **The panel** (`metalShop.panel`, ui/): the shop on one plan (a frontal 3D picture; since 2026-11-23 eight rooms
  in the parts' order - blanks, CNC, the anodizing line, the oven, packing, the utilities, the chemistry, the
  warehouse), each zone's gauges on the plan and its card under it, each zone's popup (its own picture with the
  figures over the machines, the readings, a table, today's charts); the moving machines (the hoist, the line's
  cart to the oven, the CNC machines, the saw, the chemistry's pumps); the shop's sums and the bars in work.
- **The summary process** (`metal-shop`): reads the shop's processes (`machiningProcessId`, `lineProcessId`,
  `ovenProcessId`, `qcProcessId`, `utilitiesProcessId`) and the grid (`gridProcessId` - its `buyCtKwh`):
  - the electricity now - each process's power, the line's chiller share (`chillerKw`) taken out when the
    utilities run their own chiller;
  - today's kWh and € (the price integrated over the day);
  - the bars in work - on the line, in the oven, at QC - each with its part (the machining's job that made it),
    its progress over the route (the line 70 %, the oven 15 %, QC 15 %) and the time it is ready;
  - **series** `shop.powerKw`, `shop.eurToday`;
  - `electricKw` (the shop's electricity - an Energy Field's `loadProcessIds` take it into the site's balance; the
    demo: its own meter, a sub-meter, and the Energy Ledger's account "Metal shop"), the day's peak `today.peakKw`
    (the highest 15-minute average, as the grid bills it) and `peakAt`.
- **The action panels** (2026-11-29): the CNC machines, the saw, the line's posts and the oven have green "done,
  go on" / red "alarm, stop" buttons; the workers press green as their step ends - the automation goes on only
  then; red stops the unit till a person's green (or `buttons.resetMin`); a person with `processes.control` presses
  them on the plan (`devices/lib/buttons.ts`, `ui/PanelButtons.jsx`).
- **The orders** (2026-11-29, `orders.ts`): the parts machined counted into the open orders of their part (the
  earliest due first), each one's forecast end by the part's pace and its risk; the demo's book fills itself, a
  real shop's - `orders.list`; the popup "Orders".
- **The AI** (`api.ts`): `metalShop.shift` - the shop now and the shift ahead (the orders and their risk, the jobs' ends and setups, tool
  changes, the stock under its minimum, the tanks to order, the collection tank's time to full) with the open
  warnings; `metalShop.batch` - one bar's whole way (the line's steps and coating, the oven, QC's readings);
  `metalShop.anomalies` - what is off now, each with its figures and severity.

The zones' own processes: `machining`, `anodizing-line`, `drying-oven`, `quality-control`, `shop-utilities`,
`chem-wastewater`.
