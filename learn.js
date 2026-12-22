/* Learning path: what a BMS support engineer on a lab campus needs to learn, with a place to practise each item in this simulator. */
(function () {
  SIM.LEARN = [
    ['1. Foundations', 'Learn these first. Every fault you will meet comes back to them.', [
      ['HVAC basics: air, heat and moisture', 'Supply and extract air, fresh air vs recirculation, sensible and latent heat, relative humidity and dew point (psychrometrics), why this training AHU uses 100 % outside air and how real designs vary.', 'ahu', 'Lab AHU'],
      ['Water systems: CHW, LTHW, primary and secondary', 'Flow and return, ΔT, decouplers and low-loss headers, variable-speed pumps on index dP, 2-port vs 3-port valves, sealed systems and pressurisation.', 'chiller', 'Chiller plant'],
      ['Heat sources: boilers, chillers, heat pumps, steam', 'Staging, lead/lag, anti-cycling, weather compensation, condensing pressure, COP, how required flow temperature affects heat pump efficiency, steam boiler safety (low-water cut-outs, safety valves).', 'gshp', 'Heat pumps'],
      ['Electrical controls', '24 V AC/DC, contactors and relays, Hand-Off-Auto switches, motor overloads, VSDs and their fault codes, isolators, interlocks. Volt-free contacts and status vs command.', 'strobic', 'Strobic fans'],
      ['Sensors and signals', 'NTC and PT1000 temperature sensors, pressure and differential pressure transducers, velocity probes, level sensors and float switches, 0–10 V and 4–20 mA. How each one fails.', 'office/sensors', 'Room sensors'],
      ['Control theory', 'Setpoint, process variable, output. P and PI loops, deadband, hunting, cascade control (VAV: temperature → airflow → damper), sequencing, fail-safe positions.', 'office/vav0', 'VAV box'],
    ]],
    ['2. Your plant, unit by unit', 'Open each unit, read its Learn tab, break it on the Faults tab and fix it with the resolve steps.', [
      ['Lab supply AHU', 'Frost protection, coils, humidifier, filters, duct static, fire alarm shutdown.', 'ahu', 'AHU'],
      ['Strobic lab exhaust', 'Plenum pressure, fume cupboard face velocity, bypass for plume velocity, high-static safety switch.', 'strobic', 'Strobic'],
      ['Office terminals: VAV, CAV, FCU', 'Pressure-independent VAV, CAV regulators and reheat, 4-pipe FCUs, condensate pumps, room sensors.', 'office', 'Office floor'],
      ['Server room CRACs', 'N+1 duty/standby, inlet temperature, leak detection.', 'crac', 'Server room'],
      ['Process cooling loop', 'Plate heat exchanger, equipment interlocks, loop pressure and cavitation.', 'process', 'Process loop'],
      ['Chemical store extract', 'Gas detection in % LEL, boost and evacuation levels.', 'extract', 'Chemical store'],
      ['Smoke control and fire C&E', 'Smoke layer, extract, stair pressurisation, door forces, what the fire alarm switches.', 'smoke', 'Smoke control'],
      ['Power and the generator', 'Essential and non-essential boards, ATS, start sequence, monthly tests, fuel and battery.', 'power', 'Power'],
      ['Water services', 'Cat 5 break tank and boosters, rainwater harvesting, foul pumping station.', 'cat5', 'Cat 5 tank'],
    ]],
    ['3. Working with the BMS', 'The skills you use every shift on the EBI.', [
      ['Points: AI, AO, DI, DO', 'Analogue inputs (sensors), analogue outputs (valves, dampers, speeds), digital inputs (status, alarms), digital outputs (start/stop). Read the BMS points tab on every unit.', 'office/fcu2', 'FCU points'],
      ['Alarm handling', 'Urgent vs high priority, acknowledging, finding the root cause (the first alarm is often a symptom), and never resetting a safety trip until the cause is fixed.', 'site', 'Connected site'],
      ['Trends', 'Use trends to see what happened before an alarm: check stable operation, data freshness and sensor response before diagnosing a flat line. Compare oscillation with load, valve feedback and loop settings.', 'office', 'Office trends'],
      ['Hand, Off and Auto discipline', 'Overrides hide faults and remove protection. Log every override and return it to Auto.', 'chiller', 'Chillers in Hand'],
      ['Schedules and occupancy', 'Time programmes, optimum start, out-of-hours requests, holiday shutdowns (and the water hygiene risk they create).', 'site', 'Holiday shutdown scenario'],
      ['Planned maintenance (PPM)', 'Safety devices fail silently. Testing finds them: frost stats, high limits, low-water cut-outs, generator start batteries.', 'steam', 'Steam boiler PPM'],
      ['Field checks: sensor vs reality', 'Always confirm with a calibrated handheld thermometer, a manometer or a flow hood before blaming the plant.', 'office/sensors', 'Sensors'],
    ]],
    ['4. Networks and platforms', 'How the BMS talks to its controllers.', [
      ['BACnet IP and MS/TP', 'Devices, objects (AI, AO, BI, BO, AV), properties, priority arrays, COV. Use a BACnet explorer to browse a device.', 'support', 'Support Lab BACnet exercise'],
      ['Modbus RTU and TCP', 'Registers, addresses, data types, RS-485 wiring and terminations. Common on meters, VSDs and packaged plant.', '', ''],
      ['IP networking basics', 'IP addresses, subnets, VLANs, ping and trace. Compare data age, device status and independent measurements to distinguish communications problems from plant faults.', '', ''],
      ['Tridium Niagara and JACE', 'Stations, drivers, points, histories, alarms and graphics. Niagara 4 certification is the most requested credential on BMS job specs.', '', 'Tridium University'],
      ['Honeywell EBI', 'Your site front end: alarm lists, point details, trends, schedules and graphics.', '', 'On site'],
    ]],
    ['5. Safety and compliance', 'The rules that keep people safe on a lab campus.', [
      ['Permits to work and lock-off (LOTO)', 'Never work on live plant. Isolate, lock, tag and prove dead. Confined spaces (wet wells, tanks) need a permit, gas monitor and rescue plan.', 'foul', 'Foul pumping station'],
      ['Legionella control (HSG274)', 'Cold water stored and distributed below 20 °C; hot water stored at 60 °C and distributed at 50 °C or more; regular flushing of little-used outlets; tank inspections.', 'cat5', 'Cat 5 tank temperature'],
      ['Water regulations: fluid categories', 'In the simulated category 5 water system, the mains must be protected by an air gap (Type AA or AB), as in a Cat 5 break tank.', 'cat5', 'Cat 5 air gap'],
      ['Fire alarm cause and effect', 'What every input switches, and testing it. Never leave a fire fan out of Auto.', 'smoke', 'Smoke control'],
      ['F-gas and refrigerants', 'Leak checks and who may work on refrigerant circuits.', 'chiller', 'Refrigerant leak'],
      ['Generator testing', 'Monthly on-load tests, fuel and battery checks, and recording.', 'power', 'Generator test'],
    ]],
    ['6. Research campus utilities', 'Fictional research environments: these models are for learning dependencies, not process qualification.', [
      ['Pressure cascade and HEPA filters','Compare measured pressure, supply and extract airflow, door position and filter differential. The tracer is relative, not a particle count.','cleanroom','Controlled suite'],
      ['Instrument air','Duty/standby compressor staging, receiver capacity, pressure dewpoint and distribution leakage.','aircomp','Instrument air'],
      ['Reverse osmosis','Feed, recovery, reject, storage and quality diversion.','ro','RO water'],
      ['UPS and cold storage','Power dependency, battery state, compressor cycling and air versus sample temperature.','coldstore','Cold storage'],
      ['Alarm audit and energy','Acknowledge without clearing, study event history and compare partial model electrical consumption.','alarms','Alarm console'],
    ]],
    ['7. Practise like a shift', 'Put it together.', [
      ['Mystery faults on every unit', 'Use the Practice tab: a hidden fault, found from alarms, points and trends, fixed with the resolve steps. Aim to beat your time.', 'ahu', 'Start with the AHU'],
      ['Connected site scenarios', 'Heatwave, freeze, power cut, fire, water failure. Follow the chain from the first alarm to the root cause.', 'site', 'Connected site'],
      ['A mystery fault anywhere on site', 'The hardest test: the fault can be in any of the connected units.', 'site', 'Site practice'],
    ]],
    ['8. Support engineer workbench', 'Apply UK support and commissioning skills to a fictional campus. Start with the incident desk, then complete each technical exercise.', [
      ['Incident triage and evidence','Use point values, history, an independent reference and controller status before selecting a root cause.','support','Incident desk'],
      ['Controller communications','Distinguish stale values, individual device failures, gateway faults and duplicate device IDs.','support','Comms diagnosis'],
      ['BACnet command priorities','Write and relinquish a virtual operator command; verify the effective value returns to automatic.','support','BACnet exercise'],
      ['Modbus register interpretation','Read a fictional register map; compare address reference, signedness and scaling.','support','Modbus exercise'],
      ['Signal scaling and commissioning evidence','Compare transmitter range, raw signal and controller range. Confirm virtual fault recovery.','support','Signal scaling'],
      ['Shift handover and records','Document impact, evidence, responsible team, next actions and verification; export training records.','support','Practice records'],
    ]],
    ['9. Supervised practice and shift handover','Use one session per topic. In the workplace, follow local authorisations and the approved sequence of operation.',[
      ['Read the system drawing','Trace the air path, energy source, command, feedback and independent safety chain. Predict the next event before advancing time.','ahu','AHU schematic'],
      ['Review a shift','Study overnight events and outstanding work, compare a trend against a reference, then explain what could disprove your diagnosis.','shift','Operator shift'],
      ['Document recovery','Verify automatic operation and record unresolved risks. Export the training handover and explain the decision to a mentor.','shift','Shift history'],
      ['Practise on the connected campus','Compare related equipment before and after a simulated supply failure. Identify shared services and affected areas.','site','Connected campus'],
    ]],
  ];
})();

