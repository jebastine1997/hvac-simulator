# Campus BMS Lab v2 — draft review

A browser-only, fictional pharmaceutical research campus used for BMS engineering practice. It is not AstraZeneca's system, has no client data, and it does not connect to any live BMS. All design parameters are illustrative. Never use this software to operate or commission plant or qualify environments.

## Local preview (no build or dependencies)

Run `python3 -m http.server 8000` from this directory and open http://localhost:8000. On CachyOS, Python 3 is sufficient. The simulator also works as a static Netlify site. Publishing the production branch is a separate approval step.

## v2 scope

- Retains 15 existing models and adds controlled environment AHU, instrument air compressors, laboratory RO water, critical UPS and cold storage. 22 standalone models including split DX and heat recovery ventilation, 33 campus instances and six office field-device drilldowns.
- Added shared CHW/LTHW allocation for the controlled suite, occupancy effects on air/water, mains and generator dependency, and UPS-fed sample refrigeration.
- Central alarm console: delayed active events independent of connected-view navigation, acknowledgement, high-priority shelving/expiry, history and CSV. Urgent alarms cannot be shelved. Acknowledgement does not clear a physical fault. Rule-based upstream dependency checks are hypotheses.
- Searchable point explorer and partial energy report. Occupancy schedule, browser-local session checkpoint, 5/15/60-minute trends sampled at five simulated-second intervals, separate terminal-device trends, and CSV exports.
- Safety hard-interlock fixes in lab AHU; GSHP assist applied at supply instead of reducing the secondary load energy balance; longer illustrative boiler cycling interval. Original safety models remain educational abstractions.
- Session saves pause during in-progress callback-based maintenance jobs. A refresh during this time restores the last completed checkpoint; mystery practice metadata itself is not persisted.
- Netlify remains static; no paid service, login or external AI model. UI fonts may use Google Fonts; system fallback works offline.

## Verification

```sh
for f in *.js; do node --check "$f" || exit; done
node tests/physics.cjs
node tests/views.cjs
node tests/faults.cjs
```

Physics tests cover baseline stability, equation identities, selected expected responses, a hard interlock and alarm lifecycle, and 20 minute runs of all campus scenarios. View tests exercise drawing and control definitions against mocked SVG nodes; not a browser rendering test. Fault tests inject each available fault, run 60 simulated seconds and check for non-finite result values after repair; slower alarms require longer tests.

## Model basis and limits

- Room pressure: signed incompressible orifice relationship, assumed leakage area, bounded training response. No CFD, ventilation qualification or validated containment.
- Coil transfer: effectiveness–NTU and lumped sensible heat balance. Cooling/dehumidification in the existing AHU is approximate; no manufacturer coil curves.
- Instrument air: idealised isothermal receiver mass balance and compression work. Reference: US DOE [Improving Compressed Air System Performance](https://www.energy.gov/sites/default/files/2016/03/f30/Improving%20Compressed%20Air%20Sourcebook%20version%203.pdf), storage fact sheet. No pressure-vessel design.
- RO: feed × recovery and tank mass balance; conductivity proxy, no microbiology or pharmaceutical-water release/validation.
- UPS: battery stored kWh, assumed conversion efficiencies; no detailed chemistry, harmonics or certified runtime. Cold storage: lumped thermal masses and assumed heat gains, no validated sample stability.
- Partial energy aggregate deliberately excludes unmodelled electrical loads and is not a billing-grade estimate. GSHP assistance is an equivalent heat transfer abstraction rather than a fully coupled hydraulic network.
- Real equipment curves, commissioned setpoints, plant sequence of operation and regulatory qualification are needed for engineering validation. Do not copy client documents, point tags or sensitive site details into the public repo.

### Field instrumentation (V2 review extension)
Open a standalone equipment or campus asset, then select **Field I/O**. The register provides 130 modeled input definitions for 22 equipment types (33 control-linked), including calibrated engineering ranges, point tags, illustrative Pt1000/4–20 mA/contact signals, actual vs BMS value, signal quality, and analogue output command vs actuator feedback. Inject calibration bias, frozen reading, open/short circuit, or simulated communication loss; restore all input faults from the same panel. Confirmed bad inputs raise a delayed alarm and use a last-good fallback for training; biased and frozen inputs remain plausible until investigated. Monitoring-only points do not drive the plant. Hardwired safety logic is separate. Ranges, virtual wiring, sensor response and fallback policies are illustrative, not manufacturer specifications or a validated facility design. Raw analogue outputs represent illustrative 0–10 V commands, not hardware measurements.

Run `node tests/instrumentation.cjs` to verify every field getter plus closed-loop response, fault lifecycle and fallback. Existing physics, fault and view suites remain applicable.

### Support engineer workbench
Use **Support Lab** in the header. Eight original fictional shift incidents require evidence collection, root-cause identification and an appropriate escalation/action. Related equipment simulators are linked; the incident data itself is canned, not coupled to the live plant. Interactive BACnet priority arbitration (16 slots, two writable training slots), read-only Modbus register map, analogue scaling and simulated communication symptoms are offline exercises, not protocol implementations. Practice records are locally stored and CSV-exportable, not validated audit trails or work orders. Source links are listed in the application. Run `node tests/support.cjs` for exercise logic tests.

### Operator shift
Open #shift for 25 fault scenarios across 55 ticket and asset combinations. Repeat complaint changes the underlying cause when possible, then the location where available. Run node tests/connected.cjs to exercise all combinations. The first 30 seconds establish baseline. Step the equipment after acknowledging, inspect point histories, route work, verify each exercise-specific criterion for 30 continuous simulated seconds, and export the recorded handover. Notes and progress stay in browser storage, with a dedicated ticket campus shared by the schematic, asset views, alarms, points and energy pages. The free practice campus is parked while a ticket is active. Use fictional information. The cases use simplified plant models, fixed routing and simulated specialist interventions. Local permissions, escalation paths and actual work orders are outside the training environment. Run node tests/shift.cjs to check numerical samples and recovery.
