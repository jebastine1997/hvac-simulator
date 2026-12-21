/* How to resolve each alarm, as steps you can do in the simulator: look, act, or call someone (a timed job).
   Steps follow real practice: make safe, find the cause, fix the cause, then reset and restore. A reset with the cause still there is refused or trips again. */
(function () {
  const U = SIM.UNITS, { act, look, job } = SIM.FX, f1 = SIM.f1, MIN = 60;
  const cl = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const addAlarms = (id, fn) => { const v = U[id].view, o = v.alarms; v.alarms = (I) => o(I).concat(fn(I)); };

  /* ---------- shared step sets ---------- */
  const power = () => [look('Check the power supply', (I) => (I.site ? 'This panel has lost its supply. Open the Connected site page: is the mains off, and is the generator running? Not every unit is on the generator.' : 'This panel has lost its supply.')), act('Wait for power, then check it restarts', (I) => (I.r.power ? 'Power is back. Watch it restart and check its alarms.' : 'Still no power. Restore the supply first (Connected site, Power tab).'), (I) => !!I.r.power)];
  const restoreV = (I, keys, label) => [
    look('Check the actuator: 24 V supply and feedback', (I) => { const bad = keys.filter((k) => I.acts[k].stuck); return I.pwrAct ? 'No 24 V at the actuators: the supply fuse has blown. Every actuator has gone to its fail position.' : bad.length ? 'The 24 V supply is fine. The actuator is seized: it gets the command but does not move.' : 'Supply and actuator are fine. If it is in Manual, put it back in Auto.'; }),
    job('Replace the 24 V fuse and find the short', 'pwrAct', 5 * MIN, (I) => { I.pwrAct = 0; }, (I) => !I.pwrAct),
    job('Free or replace the seized ' + label, 'stk' + keys.join(''), 20 * MIN, (I) => keys.forEach((k) => (I.acts[k].stuck = 0)), (I) => keys.every((k) => !I.acts[k].stuck)),
    act('Put it back in Auto', (I) => { keys.forEach((k) => (I.acts[k].man = 0)); return 'Back in Auto.'; }, (I) => keys.every((k) => !I.acts[k].man)),
  ];
  /* fire: make safe, call 999, investigate, reset, hand back */
  const fireSteps = (o) => [
    act('Raise the alarm and evacuate', (I) => { I.evac = 1; return 'Everyone is leaving and the door is shut. Nobody goes back in.'; }, (I) => !!I.evac),
    job('Call the fire brigade (999) and meet them', 'brigade', 12 * MIN, (I) => { o.out(I); return 'Fire brigade: the fire is out and they have handed the area back to site.'; }, (I) => !o.burning(I)),
    look('Find out why it started', o.why),
  ];
  const handBack = (o) => act('Let people back in', (I) => { const no = o.no(I); if (no) return 'Not yet: ' + no; I.evac = 0; return 'Area handed back to its users.'; }, (I) => !I.evac);

  /* =================== STROBIC =================== */
  {
    const fanReset = (i) => act('Reset fan ' + (i + 1), (I) => {
      const f = I.F[i];
      if (I.burnt[i]) return 'Refused: the motor is burnt out. It must be replaced first.';
      if (f.fail === 'ol' && I.mot[i].T > 100) return 'Refused: the overload will not reset while the motor is hot (' + Math.round(I.mot[i].T) + ' °C). Let it cool.';
      f.trip = 0; f.fail = ''; f.wait = 0; f.proof = 0;
      const cause = I.drift || I.sfail ? ' The pressure sensor is still wrong, so it may trip again.' : '';
      return 'Fan ' + (i + 1) + ' reset.' + cause;
    }, (I) => !I.F[i].fail);
    const sensor = () => [look('Compare the PT with a handheld manometer', (I) => (I.sfail ? 'The PT reads 0 Pa but the handheld shows ' + Math.round(I.r.Pp) + ' Pa: the sensor has failed.' : I.drift ? 'The PT reads 200 Pa less negative than the handheld: it has drifted. The controller is driving the plenum too hard.' : 'The PT agrees with the handheld. The reading is real.')),
      job('Recalibrate or replace the pressure sensor', 'pt', 20 * MIN, (I) => { I.drift = 0; I.sfail = 0; }, (I) => !I.drift && !I.sfail)];
    const toAuto = act('Return fans and dampers to Auto', (I) => { I.fm = I.fm.map((m) => (m === 'hand' ? 'auto' : m)); for (const k in I.acts) I.acts[k].man = 0; I.supMan = 0; return 'Back in Auto.'; }, (I) => !I.fm.includes('hand') && Object.values(I.acts).every((a) => !a.man));
    const why = (I) => { const r = I.r, c = []; if (r.fv < 0.4) c.push('the face velocity was only ' + r.fv.toFixed(2) + ' m/s'); if (!I.F.some((f) => f.en)) c.push('no exhaust fan was running'); if (I.acts.ris.pos < 0.5) c.push('the riser damper was shut'); if (r.Pm > -300) c.push('the plenum suction was weak (' + Math.round(r.Pm) + ' Pa)'); return c.length ? 'Solvent vapour built up because ' + c.join(', ') + '. Fix the extraction first.' : 'The extraction looks normal now. Vapour built up while it was not working properly. Check the incident log.'; };
    const clear = act('Ventilate and wait for the air to clear', (I) => (I.cL < 50 ? 'The air is clear.' : 'Fume level ' + Math.round(I.cL) + ' % of the limit. Keep the extraction running and wait.'), (I) => I.cL < 50);
    const evac = act('Evacuate the lab and close the door', (I) => { I.evac = 1; return 'Lab users are out. Nobody goes back in until the air is clear.'; }, (I) => !!I.evac);
    const ext = look('Find why fumes are not being removed', why);
    addAlarms('strobic', (I) => [['evacd', !!I.evac, 0, 'H', 'Lab closed: people evacuated', ['lab'], 'The lab is empty and shut.', ['Is the cause fixed? Is the air clear?'], ['Hand the lab back once it is safe.']]]);
    U.strobic.view.fix = (I, k) => {
      const m = k.match(/^([a-z]+)(\d)$/), i = m ? +m[2] : -1, n = i + 1;
      if (k === 'off') return [act('Enable the exhaust system', (I) => { I.sys = 'auto'; return 'Enabled.'; }, (I) => I.sys !== 'off')];
      if (k === 'pwr') return power();
      if (k === 'none') return [look('Find out why each fan is unavailable', (I) => I.F.map((f, j) => 'Fan ' + (j + 1) + ': ' + (I.burnt[j] ? 'motor burnt out' : f.fail ? 'failed (' + f.fail + ')' : I.fm[j] === 'off' ? 'switched Off' : 'available')).join('. ') + '.'), act('Set both fans to Auto', (I) => { I.fm = ['auto', 'auto']; return 'Done.'; }, (I) => I.fm.every((x) => x === 'auto')), fanReset(I.duty), fanReset(1 - I.duty)];
      if (k === 'fire') return fireSteps({ burning: (I) => I.fire >= 0, out: (I) => { I.fire = -1; I.lel = [5, 5, 5]; }, why });
      if (k === 'evacd') return [look('Check it is safe', (I) => (I.fire >= 0 ? 'The fire is still burning.' : I.cL > 50 ? 'Fumes are still ' + Math.round(I.cL) + ' % of the limit.' : Math.max(...I.lel) > 25 ? 'Flammable vapour still high in the cupboards.' : 'Air is clear and the extraction is working.')), handBack({ no: (I) => (I.fire >= 0 ? 'the fire is still burning.' : I.cL > 50 ? 'the fume level is ' + Math.round(I.cL) + ' % of the limit.' : Math.max(...I.lel) > 25 ? 'flammable vapour is still above 25 % LEL.' : '') })];
      if (k === 'evac' || k === 'labh' || k === 'lel') return [evac, ext, k === 'lel' ? act('Wait for the vapour to clear', (I) => (Math.max(...I.lel) < 25 ? 'Clear.' : 'Still ' + Math.round(Math.max(...I.lel)) + ' % LEL.'), (I) => Math.max(...I.lel) < 25) : clear];
      if (k === 'cor') return [look('Is the lab positive to the corridor?', (I) => 'Lab pressure ' + f1(I.r.Pr) + ' Pa. ' + (I.r.Pr > 0 ? 'Yes: fumes are pushed out. Restore the exhaust or reduce the supply.' : 'No, it is negative again: the corridor will clear.')), act('Clear the corridor and wait', (I) => (I.cC < 25 ? 'Corridor clear.' : 'Corridor at ' + Math.round(I.cC) + ' %. Wait.'), (I) => I.cC < 25)];
      if (k === 'reent') return [look('Check wind and plume velocity', (I) => 'Wind ' + I.wind + ' m/s, nozzle ' + f1(I.r.v) + ' m/s (minimum ' + I.vmin + '). ' + (I.acts.byp.stuck || I.acts.byp.man ? 'The bypass damper is stuck or in Manual, so it cannot add air to keep the plume fast.' : 'In strong wind the plume needs more speed.')), act('Raise the minimum discharge velocity to 18 m/s', (I) => { I.vmin = 18; return 'Set. The bypass opens more to keep the plume fast.'; }, (I) => I.vmin >= 18), ...restoreV(I, ['byp'], 'bypass damper actuator').slice(2)];
      if (k === 'cas' || k === 'cst') {
        const L = [look('Find out why the suction went so high', (I) => [I.drift || I.sfail ? 'the pressure sensor is wrong' : '', I.fm.includes('hand') ? 'a fan is in Hand' : '', I.acts.ris.pos < 0.3 ? 'the riser damper is shut' : '', I.acts.byp.man || I.acts.byp.stuck ? 'the bypass is in Manual or stuck' : ''].filter(Boolean).join(', ') || 'No cause left now. Check the incident log.'),
          look('Test the high-static safety switch', (I) => (I.hsFail ? 'It did NOT trip at −1200 Pa: the switch has failed.' : 'It trips correctly at −1200 Pa.')), job('Replace the high-static switch', 'hs', 30 * MIN, (I) => { I.hsFail = 0; }, (I) => !I.hsFail), ...sensor(), toAuto];
        if (k === 'cst') return L;
        return [act('Stop the exhaust and isolate it (permit to work)', (I) => { I.sys = 'off'; I.fm = ['off', 'off']; return 'Isolated. The labs have no extraction: they must stay closed.'; }, (I) => I.sys === 'off' || !I.collapsed),
          job('Ductwork contractor repairs the plenum casing', 'cas', 120 * MIN, (I) => { I.collapsed = 0; I.stress = 0; }, (I) => !I.collapsed, (I) => (I.sys !== 'off' ? 'Refused: the contractor will not work on a live system. Isolate it first.' : '')),
          ...L, act('Restart the exhaust in Auto', (I) => { if (I.collapsed) return 'Refused: the casing is still damaged.'; I.sys = 'auto'; I.fm = ['auto', 'auto']; return 'Restarted.'; }, (I) => I.sys !== 'off' && !I.collapsed)];
      }
      if (k === 'chg') return [look('Check the standby took over', (I) => 'Fan ' + (2 - I.duty) + (I.F[1 - I.duty].en ? ' is running and holding the plenum.' : ' is NOT running.') + ' Now fix the duty fan: open its own alarm.')];
      if (k === 'plo' || k === 'phi' || k === 'sen') return [toAuto, ...sensor(), look('Check the dampers', (I) => 'Riser ' + SIM.pc(I.acts.ris.pos) + ', bypass ' + SIM.pc(I.acts.byp.pos) + (I.pwrAct ? '. No 24 V at the actuators.' : '.'))];
      if (k === 'vlo') return [toAuto, ...restoreV(I, ['byp'], 'bypass damper actuator').slice(0, 3)];
      if (k === 'fv') return [ext, toAuto, ...restoreV(I, ['ris'], 'riser damper actuator').slice(0, 3)];
      if (k === 'rp') return [look('Compare exhaust and supply', (I) => 'Exhaust ' + f1(Math.max(I.r.Qr, 0)) + ' m³/s, supply ' + f1(I.r.Qs) + ' m³/s. ' + (I.r.Qr < I.r.Qs ? 'Supply is more than exhaust, so the lab is pushed positive.' : 'Exhaust is more, so it should go negative.') + (I.supStuck ? ' The supply is stuck and not tracking.' : '')), ...(I.site ? [] : [job('Fix the supply air tracking', 'sup', 20 * MIN, (I) => { I.supStuck = 0; I.supMan = 0; }, (I) => !I.supStuck && !I.supMan)]), toAuto];
      if (k === 'man') return [toAuto, act('Set any fan switched Off back to Auto', (I) => { I.fm = ['auto', 'auto']; return 'Done.'; }, (I) => I.fm.every((x) => x === 'auto'))];
      if (k.startsWith('dis')) { const a = k.slice(3); return restoreV(I, [a], 'actuator'); }
      if (m && m[1] === 'vsd') return [look('Read the fault code on the VSD', (I) => 'Fault: overcurrent after a supply dip. The motor and cables test fine.'), fanReset(i)];
      if (m && m[1] === 'nf') return [look('Check the air path and the motor', (I) => (I.acts.ris.pos < 0.3 && I.acts.byp.pos < 0.3 ? 'Riser and bypass are both shut: the fan had nowhere to pull air from.' : I.F[1 - i].en ? 'The other fan was running fast and made the plenum so negative that this one stalled.' : 'Air path open, motor turns. Probably a stall.')), toAuto, fanReset(i)];
      if (m && m[1] === 'df') return [...restoreV(I, ['f' + i], 'fan damper actuator').slice(0, 3), fanReset(i)];
      if (m && m[1] === 'hs') return [...sensor(), toAuto, fanReset(i)];
      if (m && m[1] === 'ol') return [look('Check the motor and why it overloaded', (I) => 'Motor ' + Math.round(I.mot[i].T) + ' °C. ' + (I.drift || I.sfail ? 'The pressure sensor is wrong, so the fan was driven to full speed.' : I.fm[i] === 'hand' ? 'The fan was in Hand at high speed.' : 'Heavy load.')), ...sensor(), toAuto, act('Wait for the motor to cool', (I) => (I.mot[i].T < 100 ? 'Cool enough.' : Math.round(I.mot[i].T) + ' °C. Wait.'), (I) => I.mot[i].T < 100), fanReset(i)];
      if (m && m[1] === 'bt') return [act('Isolate and lock off fan ' + n, (I) => { I.fm[i] = 'off'; return 'Locked off. If there is smoke, raise the fire alarm.'; }, (I) => I.fm[i] === 'off' || !I.burnt[i]),
        look('Test the motor overload relay', (I) => (I.olFail ? 'It never tripped: the overload relay has failed. That is why the motor burnt out.' : 'The relay works.')), job('Replace the overload relay', 'olr', 20 * MIN, (I) => { I.olFail = 0; }, (I) => !I.olFail),
        job('Motor contractor replaces the fan ' + n + ' motor', 'mot' + i, 120 * MIN, (I) => { I.burnt[i] = 0; I.burnT[i] = 0; I.mot[i].T = 20; I.F[i].fail = ''; }, (I) => !I.burnt[i], (I) => (I.fm[i] !== 'off' ? 'Refused: isolate and lock off the motor first.' : '')),
        act('Return fan ' + n + ' to Auto', (I) => { if (I.burnt[i]) return 'Refused: motor not replaced yet.'; I.fm[i] = 'auto'; return 'Back in service.'; }, (I) => I.fm[i] === 'auto' && !I.burnt[i])];
      if (m && m[1] === 'mt') return [look('Why is it working so hard?', (I) => (I.drift || I.sfail ? 'The pressure sensor is wrong, so the controller drives the fan to full speed.' : I.fm[i] === 'hand' ? 'It is in Hand.' : 'Both suction and airflow are high.')), ...sensor(), toAuto];
      if (m && m[1] === 'fo') return [act('Set fan ' + n + ' to Auto', (I) => { I.fm[i] = 'auto'; return 'Done.'; }, (I) => I.fm[i] === 'auto')];
      return [];
    };
  }

  /* =================== AHU =================== */
  {
    const fanReset = act('Reset the supply fan', (I) => { const f = I.fan; if (f.fail === 'ol' && I.mot.T > 100) return 'Refused: motor still hot (' + Math.round(I.mot.T) + ' °C).'; f.trip = 0; f.fail = ''; f.wait = 0; f.proof = 0; return 'Reset.' + (I.belt ? ' The belt is still broken: it will fail again.' : ''); }, (I) => !I.fan.fail);
    const lthw = (I) => [look('Check the heating water at the coil', (I) => 'Heating water ' + f1(I.r.TH) + ' °C, flow ' + f1(I.r.flowH) + ' kg/s, preheat valve ' + SIM.pc(I.acts.hv.pos) + '. ' + (I.r.TH < 40 ? 'Too cool: ' + (I.site ? 'check the boilers (Connected site).' : 'the heating supply is lost (Supplies tab).') : 'Heating water is available.')),
      ...(I.site ? [] : [act('Restore the heating water supply', (I) => { I.sup.lthwOn = 1; I.sup.lthwT = Math.max(I.sup.lthwT, 70); return 'Heating water restored at ' + I.sup.lthwT + ' °C.'; }, (I) => I.sup.lthwOn && I.sup.lthwT >= 60)])];
    const sensor = [look('Compare the supply sensor with a probe', (I) => (I.drift ? 'The BMS sensor reads 5 °C higher than the probe. The controller thinks the air is warm and under-heats.' : 'The sensor agrees with the probe.')), job('Replace the supply air sensor', 'sat', 20 * MIN, (I) => { I.drift = 0; }, (I) => !I.drift)];
    const toAuto = act('Return the AHU, fan and valves to Auto', (I) => { if (I.mode !== 'off') I.mode = 'auto'; for (const k in I.acts) I.acts[k].man = 0; return 'Back in Auto.'; }, (I) => I.mode !== 'hand' && Object.values(I.acts).every((a) => !a.man));
    const supplies = (I, kind) => I.site ? [look('Trace it back to the plant', (I) => (kind === 'chw' ? 'Chilled water ' + f1(I.r.TC) + ' °C, flow ' + f1(I.r.flowC) + ' kg/s. Open the Chillers on the Connected site.' : kind === 'stm' ? 'No usable steam. Open the Steam boiler on the Connected site.' : 'Open the Boilers on the Connected site.'))]
      : [act('Restore the ' + (kind === 'chw' ? 'chilled water' : kind === 'stm' ? 'steam' : 'heating water') + ' supply', (I) => { const s = I.sup; if (kind === 'chw') { s.chwOn = 1; s.chwT = Math.min(s.chwT, 7); } else if (kind === 'stm') s.steamOn = 1; else { s.lthwOn = 1; s.lthwT = Math.max(s.lthwT, 70); } return 'Supply restored.'; }, (I) => (kind === 'chw' ? I.sup.chwOn && I.sup.chwT <= 8 : kind === 'stm' ? I.sup.steamOn : I.sup.lthwOn && I.sup.lthwT >= 60))];
    const roomWhy = look('Trace the cause', (I) => { const r = I.r, c = []; if (!I.fan.en) c.push('the supply fan is not running'); if (I.drift) c.push('the supply sensor may be wrong'); if (r.TC > 12 || r.flowC < 0.1) c.push('no usable chilled water'); if (r.TH < 40) c.push('no usable heating water'); if (!r.steamOK) c.push('no steam for the humidifier'); for (const k in I.acts) if (I.acts[k].stuck || I.acts[k].man) c.push(k + ' actuator stuck or in Manual'); return c.length ? 'Causes found: ' + c.join(', ') + '.' : 'The AHU is working now. The room will recover. Watch the trend.'; });
    U.ahu.view.fix = (I, k) => {
      if (k === 'off') return [act('Set the AHU to Auto', (I) => { I.mode = 'auto'; return 'Enabled.'; }, (I) => I.mode !== 'off')];
      if (k === 'pwr') return power();
      if (k === 'ce') return [look('Check the fire alarm panel', (I) => 'The fire alarm is active, so the AHU is held off by cause and effect. Find and deal with the fire first.'), act('Wait for the fire alarm to be reset', (I) => (I.r.stopCE ? 'Still held off. The fire alarm must be reset on the panel (Smoke control).' : 'Released. The AHU restarts.'), (I) => !I.r.stopCE)];
      if (k === 'smk') return [act('Keep the AHU off and tell the fire team', (I) => { I.mode = 'off'; return 'AHU off. The duct smoke detector also holds it off.'; }, (I) => I.mode === 'off' || !I.smoke), job('Find the smoke source and clean the duct', 'smk', 30 * MIN, (I) => { I.smoke = 0; return 'A slipping belt had overheated. Fixed and the duct cleaned.'; }, (I) => !I.smoke), act('Restart the AHU', (I) => { if (I.smoke) return 'Refused: smoke still detected.'; I.mode = 'auto'; return 'Restarted.'; }, (I) => I.mode === 'auto' && !I.smoke)];
      if (k === 'frost') return [...lthw(I), ...restoreV(I, ['hv'], 'preheat valve actuator').slice(0, 3),
        act('Reset the frost stat', (I) => { if (I.r.TH < 40 || (!I.site && !I.sup.lthwOn)) return 'Refused by good practice: the heating water is only ' + f1(I.r.TH) + ' °C. The coil would freeze again. Restore the heating first.'; if (I.acts.hv.stuck || I.pwrAct) return 'Refused: the preheat valve cannot open. Fix it first.'; I.frost = 0; I.frostT = 0; return 'Frost stat reset. The AHU restarts: watch the air off the coil.'; }, (I) => !I.frost)];
      if (k === 'ice') return [...lthw(I), act('Keep the heating valve open and wait', (I) => (I.ice < 5 ? 'The ice has melted.' : 'Ice ' + Math.round(I.ice) + ' %. Warm water must flow through the coil.'), (I) => I.ice < 5)];
      if (k === 'burst') return [act('Isolate the coil: stop the AHU and shut its valves', (I) => { I.mode = 'off'; I.coilIso = 1; return 'Isolated. The heating water stops leaking.'; }, (I) => !!I.coilIso || !I.burst),
        look('Test the frost stat', (I) => (I.frostFail ? 'It did not trip at 4 °C: the frost stat has failed. That is why the coil froze.' : 'The frost stat works.')), job('Replace the frost stat', 'fst', 30 * MIN, (I) => { I.frostFail = 0; }, (I) => !I.frostFail),
        job('Coil contractor replaces the heating coil', 'coil', 240 * MIN, (I) => { I.burst = 0; I.ice = 0; I.coilIso = 0; I.Tcw = 15; }, (I) => !I.burst, (I) => (!I.coilIso ? 'Refused: isolate the coil first.' : '')),
        act('Restart the AHU in Auto', (I) => { if (I.burst) return 'Refused: the coil is not replaced.'; I.mode = 'auto'; I.frost = 0; return 'Restarted.'; }, (I) => I.mode === 'auto' && !I.burst)];
      if (k === 'fan') return [look(I.fan.fail === 'ol' ? 'Check the motor' : 'Read the VSD fault code', (I) => (I.fan.fail === 'ol' ? 'Motor ' + Math.round(I.mot.T) + ' °C. Was it in Hand at full speed, or the filter blocked?' : 'Overcurrent after a supply dip. Motor tests fine.')), act('Wait for the motor to cool', (I) => (I.mot.T < 100 ? 'Cool.' : 'Still ' + Math.round(I.mot.T) + ' °C.'), (I) => I.mot.T < 100), fanReset];
      if (k === 'nf') return [look('Check the belt and the air path', (I) => (I.belt ? 'The fan belt has snapped: the motor runs but the fan does not turn.' : I.acts.fa.pos < 0.5 ? 'The fresh-air damper is shut.' : 'Belt fine. Possible stall.')), job('Fit a new fan belt', 'belt', 45 * MIN, (I) => { I.belt = 0; }, (I) => !I.belt), fanReset];
      if (k === 'df') return [...restoreV(I, ['fa'], 'fresh-air damper actuator').slice(0, 3), fanReset];
      if (k === 'filt') return [job('Change the filters', 'filt', 30 * MIN, (I) => { I.filt = 0; I.L = 0.2; }, (I) => I.r.dpF < 200)];
      if (k === 'air') return [look('Why is the airflow short?', (I) => (I.r.dpF > 250 ? 'The filter is dirty (' + Math.round(I.r.dpF) + ' Pa).' : I.belt ? 'Belt snapped.' : I.acts.fa.pos < 0.9 ? 'Fresh-air damper not fully open.' : 'The fan is at full speed but cannot reach the target.')), job('Change the filters', 'filt', 30 * MIN, (I) => { I.filt = 0; I.L = 0.2; }, (I) => I.r.dpF < 200)];
      if (k === 'sat') return [roomWhy, ...sensor, toAuto];
      if (k === 'hot' || k === 'cold' || k === 'wet' || k === 'dry') return [roomWhy, ...sensor, toAuto, ...supplies(I, k === 'hot' || k === 'wet' ? 'chw' : k === 'dry' ? 'stm' : 'lthw')];
      if (k === 'tray') return [look('Check the condensate pump', (I) => (I.cpumpF ? 'The condensate pump has failed: water is not being pumped away.' : 'The pump runs. Drain line blocked?')), job('Replace the condensate pump', 'cp', 30 * MIN, (I) => { I.cpumpF = 0; }, (I) => !I.cpumpF), act('Wait for the tray to empty', (I) => (I.tray < 80 ? 'Tray level normal.' : Math.round(I.tray) + ' %.'), (I) => I.tray < 80)];
      if (k === 'nolthw') return [...lthw(I), ...supplies(I, 'lthw')];
      if (k === 'nochw') return supplies(I, 'chw');
      if (k === 'nostm') return supplies(I, 'stm');
      if (k === 'mt') return [look('Why is it working so hard?', (I) => (I.mode === 'hand' ? 'It is in Hand.' : I.r.dpF > 250 ? 'Dirty filter.' : 'High airflow demand.')), toAuto];
      if (k === 'man') return [toAuto];
      if (k.startsWith('dis')) return restoreV(I, [k.slice(3)], 'actuator');
      return [];
    };
  }

  /* =================== CHILLERS AND BOILERS =================== */
  ['chiller', 'boiler'].forEach((id) => {
    U[id].view.fix = (I, k) => {
      const cool = I.kind === 'cool', C = I.C, un = C.unit.toLowerCase();
      const reset = (i) => act('Reset ' + un + ' ' + (i + 1), (I) => {
        const u = I.U[i];
        if (u.dead) return 'Refused: it is destroyed and must be replaced.';
        if (u.fail === 'hl' && u.Tl > 90) return 'Refused: it is still too hot (' + Math.round(u.Tl) + ' °C).';
        if (u.fail === 'lp' && !cool && I.psys < 0.8) return 'Refused: system pressure ' + f1(I.psys) + ' bar. Fix the pressure first.';
        if (u.fail === 'lp' && cool && I.charge < 0.5) return 'Refused: refrigerant charge is still too low.';
        if (u.fail === 'flame' && (I.gasOff || u.flameF)) { u.fail = ''; u.trip = 0; u.st = 'off'; return 'Reset, but the burner fault is still there: it will lock out again.'; }
        u.fail = ''; u.trip = 0; u.st = 'off'; return C.unit + ' ' + (i + 1) + ' reset. It restarts when needed.';
      }, (I) => !I.U[i].fail);
      const pumpReset = (i) => act('Reset secondary pump ' + (i + 1), (I) => { const p = I.P[i]; p.trip = 0; p.fail = ''; p.proof = 0; return 'Reset.'; }, (I) => !I.P[i].fail);
      const sens = [look(cool ? 'Compare the leaving temperature sensor with a probe' : 'Compare the flow sensor with a probe', (I) => (I.drift ? 'The sensor is stuck at ' + (cool ? 15 : 20) + ' °C. The ' + un + 's are being driven far too hard.' : 'The sensor agrees with the probe.')), job('Replace the temperature sensor', 'sens', 20 * MIN, (I) => { I.drift = 0; }, (I) => !I.drift)];
      const leak = [look('Walk the system: find the leak', (I) => (I.leakF ? 'Found: a leaking joint in the plant room.' : 'No leak in the plant room. Check the coils out in the building: a burst AHU coil?')), job('Repair the leak', 'leak', 45 * MIN, (I) => { I.leakF = 0; }, (I) => !I.leakF),
        look('Check the pressurisation unit', (I) => (I.pzFail ? 'It has failed: it is not topping the system up.' : 'It is working.')), job('Repair the pressurisation unit', 'pz', 30 * MIN, (I) => { I.pzFail = 0; }, (I) => !I.pzFail),
        job('Top the system up to 1.5 bar', 'fill', 10 * MIN, (I) => { I.psys = 1.5; }, (I) => I.psys >= 1.3, (I) => (I.leakF ? 'Refused: repair the leak first, or the water just runs out again.' : ''))];
      const m = k.match(/^f(\d)([a-z]+)$/);
      if (k === 'off') return [act('Enable the plant', (I) => { I.sys = 'auto'; return 'Enabled.'; }, (I) => I.sys !== 'off')];
      if (k === 'pwr') return power();
      if (m) {
        const i = +m[1], f = m[2], n = i + 1;
        if (f === 'flow') return [look('Check primary pump ' + n + ' and the flow switch', (I) => (I.U[i].ppTrip ? 'Primary pump ' + n + ' has tripped: no flow through the ' + un + '.' : I.fsFail ? 'The flow switch has failed.' : 'Pump running. The flow switch saw no flow for a moment.')), act('Reset primary pump ' + n, (I) => { I.U[i].ppTrip = 0; return 'Pump reset.'; }, (I) => !I.U[i].ppTrip), job('Replace the flow switch', 'fs', 20 * MIN, (I) => { I.fsFail = 0; }, (I) => !I.fsFail), reset(i)];
        if (f === 'hp') return [look('Check the condenser', (I) => (I.condF ? 'The condenser fans are not running: the heat cannot be rejected.' : 'Condenser fans run. It is ' + f1(I.Tamb) + ' °C outside: hot weather raises the head pressure.')), job('Repair the condenser fans', 'cond', 60 * MIN, (I) => { I.condF = 0; }, (I) => !I.condF), reset(i)];
        if (f === 'lp' && cool) return [look('Look for a refrigerant leak', (I) => 'Charge is ' + Math.round(I.charge * 100) + ' %. ' + (I.refLeak ? 'Oil stains at a flare joint: a leak.' : '')), job('Refrigeration engineer repairs the leak and recharges', 'ref', 180 * MIN, (I) => { I.refLeak = 0; I.charge = 1; }, (I) => I.charge > 0.95 && !I.refLeak), reset(i)];
        if (f === 'lp') return [...leak, reset(i)];
        if (f === 'frz') return [...sens, reset(i)];
        if (f === 'trip') return [look('Read the controller fault code', (I) => 'General trip: compressor protection. Nothing wrong found.'), reset(i)];
        if (f === 'flame') return [look('Check the gas supply and the burner', (I) => (I.gasOff ? 'No gas pressure: the supply valve has shut or the meter has a fault.' : I.U[i].flameF ? 'Gas is fine. The flame detector or ignition has failed.' : 'Gas and burner look fine.')), job('Gas engineer restores the gas and repairs the burner', 'gas' + i, 60 * MIN, (I) => { I.gasOff = 0; I.U[i].flameF = 0; }, (I) => !I.gasOff && !I.U[i].flameF), reset(i)];
        if (f === 'hl') return [...sens, act('Wait for it to cool', (I) => (I.U[i].Tl < 90 ? 'Cool enough.' : Math.round(I.U[i].Tl) + ' °C.'), (I) => I.U[i].Tl < 90), reset(i)];
        if (f === 'burst') return [act('Isolate ' + un + ' ' + n, (I) => { I.U[i].mode = 'off'; return 'Isolated and drained.'; }, (I) => I.U[i].mode === 'off' || !I.U[i].dead),
          look(cool ? 'Test the freeze protection' : 'Test the high-limit thermostat', (I) => (cool ? (I.frzFail ? 'Freeze protection did not act: it has failed.' : 'It works.') : I.hlFail ? 'The high-limit did not trip at 95 °C: it has failed.' : 'It works.')),
          job(cool ? 'Replace the freeze protection' : 'Replace the high-limit thermostat', 'prot', 30 * MIN, (I) => { if (cool) I.frzFail = 0; else I.hlFail = 0; }, (I) => (cool ? !I.frzFail : !I.hlFail)), ...sens,
          job('Contractor replaces ' + un + ' ' + n, 'rep' + i, 480 * MIN, (I) => { Object.assign(I.U[i], { dead: 0, fail: '', st: 'off', burnT: 0, Tl: cool ? 10 : 40 }); }, (I) => !I.U[i].dead, (I) => (I.U[i].mode !== 'off' ? 'Refused: isolate it first.' : '')),
          act('Return ' + un + ' ' + n + ' to Auto', (I) => { if (I.U[i].dead) return 'Refused: not replaced yet.'; I.U[i].mode = 'auto'; return 'Back in service.'; }, (I) => I.U[i].mode === 'auto' && !I.U[i].dead)];
      }
      if (/^sc\d$/.test(k)) return [look('Why is it starting so often?', (I) => 'The load is smaller than the ' + un + "'s minimum, so it keeps cycling. In real life: check the setpoint band and the minimum load. The alarm clears as the starts age out of the hour.")];
      if (k === 'nou') return [look('Why is each ' + un + ' unavailable?', (I) => I.U.map((u, i) => C.unit + ' ' + (i + 1) + ': ' + (u.dead ? 'destroyed' : u.fail ? 'locked out (' + u.fail + ')' : u.mode === 'off' ? 'switched Off' : 'available')).join('. ') + '. Open each one\'s own alarm for its fix.'), act('Set both to Auto', (I) => { I.U.forEach((u) => (u.mode = 'auto')); return 'Done.'; }, (I) => I.U.every((u) => u.mode === 'auto'))];
      if (/^p\d$/.test(k)) { const i = +k[1]; return [look('Check the pump', (I) => 'Pump ' + (i + 1) + ' ' + (I.P[i].fail === 'trip' ? 'tripped on its VSD (overcurrent).' : 'ran but proved no flow: valves shut or air in the pump?')), pumpReset(i)]; }
      if (k === 'nof') return [act('Set both secondary pumps to Auto', (I) => { I.pm = ['auto', 'auto']; return 'Done.'; }, (I) => I.pm.every((x) => x === 'auto')), pumpReset(I.pduty), pumpReset(1 - I.pduty), ...(cool ? [] : leak)];
      if (k === 'hot' || k === 'coldw') return [look('Why is the water off temperature?', (I) => { const run = I.U.filter((u) => u.st === 'run').length; return run + ' of 2 ' + un + 's running. ' + I.U.map((u, i) => (u.fail ? C.unit + ' ' + (i + 1) + ' locked out (' + u.fail + '). ' : '')).join('') + (cool && I.condF ? 'Condenser fans failed. ' : '') + (!cool && I.gasOff ? 'No gas. ' : '') + (I.drift ? 'Sensor may be wrong. ' : ''); }), ...sens];
      if (k === 'cold') return sens;
      if (k === 'ref') return [job('Refrigeration engineer repairs the leak and recharges', 'ref', 180 * MIN, (I) => { I.refLeak = 0; I.charge = 1; }, (I) => I.charge > 0.95 && !I.refLeak)];
      if (k === 'psl') return leak;
      if (k === 'ket') return [act('Stop the boilers now', (I) => { I.U.forEach((u) => (u.mode = 'off')); return 'Burners off. Pumps keep running to carry the heat away.'; }, (I) => I.U.every((u) => u.mode === 'off') || !I.U.some((u) => u.Tl > 105)),
        look('Test the high-limit thermostat', (I) => (I.hlFail ? 'It never tripped: it has failed.' : 'It works.')), job('Replace the high-limit thermostat', 'prot', 30 * MIN, (I) => { I.hlFail = 0; }, (I) => !I.hlFail), ...sens,
        act('Return the boilers to Auto', (I) => { if (I.U.some((u) => u.Tl > 90)) return 'Refused: still above 90 °C. Wait.'; if (I.hlFail || I.drift) return 'Refused: fix the high-limit and sensor first.'; I.U.forEach((u) => (u.mode = 'auto')); return 'Back in Auto.'; }, (I) => I.U.every((u) => u.mode === 'auto'))];
      if (k === 'dec' || k === 'dp') return [look('Check the pumps and units', (I) => 'Secondary flow ' + f1(I.r.Fs) + ' kg/s, primary ' + f1(I.r.Fp) + ' kg/s, index dP ' + Math.round(I.r.dPix) + ' kPa. Bring on the lag ' + un + ' or check for a failed pump.')];
      if (k === 'dpf') return [job('Replace the index dP sensor', 'dps', 20 * MIN, (I) => { I.dpFail = 0; }, (I) => !I.dpFail)];
      if (k === 'un') return [look('Which loads are short?', (I) => 'Raise the plant output: are both ' + un + 's available? Is the water temperature right?')];
      if (k.startsWith('v')) return restoreV(I, [k.slice(1)], 'valve actuator');
      if (k === 'man') return [act('Return pumps and ' + un + 's to Auto', (I) => { I.pm = ['auto', 'auto']; I.U.forEach((u) => { if (!u.dead) u.mode = 'auto'; }); for (const a in I.acts) I.acts[a].man = 0; return 'Done.'; }, (I) => !I.pm.includes('hand') && !I.U.some((u) => u.mode !== 'auto' && !u.dead))];
      return [];
    };
  });

  /* =================== STEAM BOILER =================== */
  {
    const resetLock = act('Reset the lockout', (I) => { if (I.dead) return 'Refused: the boiler is damaged.'; if (I.lock === 'lw2' && I.lvl < 35) return 'Refused by good practice: the water level is only ' + Math.round(I.lvl) + ' %. Never fire a boiler that has run low until the level is back and it has been checked.'; I.lock = ''; I.lw2 = 0; I.bst = 'off'; return 'Reset. It purges and relights.' + (I.flameF ? ' The burner fault is still there: it will lock out again.' : ''); }, (I) => !I.lock);
    const feed = [look('Check the feed pump and feed tank', (I) => (I.tankEmpty ? 'The feed tank is empty: the make-up water valve has shut.' : I.fpFail ? 'The feed pump has failed.' : 'Feed system is working: level ' + Math.round(I.lvl) + ' %.')),
      job('Refill the feed tank (open the make-up valve)', 'tank', 15 * MIN, (I) => { I.tankEmpty = 0; }, (I) => !I.tankEmpty), job('Repair the feed pump', 'fp', 45 * MIN, (I) => { I.fpFail = 0; }, (I) => !I.fpFail),
      act('Wait for the level to recover', (I) => (I.lvl >= 40 ? 'Level ' + Math.round(I.lvl) + ' %: normal.' : 'Level ' + Math.round(I.lvl) + ' %. Wait.'), (I) => I.lvl >= 40)];
    const safety = [look('Test the low-water cut-outs, pressure switch and safety valve', (I) => [I.lwcoFail ? 'Low-water cut-outs FAILED' : 'Cut-outs OK', I.pswStuck ? 'pressure switch STUCK ON' : 'pressure switch OK', I.svStuck ? 'safety valve STUCK SHUT' : 'safety valve OK'].join(', ') + '.'),
      job('Replace the low-water cut-outs', 'lwco', 60 * MIN, (I) => { I.lwcoFail = 0; }, (I) => !I.lwcoFail), job('Replace the pressure switch', 'psw', 30 * MIN, (I) => { I.pswStuck = 0; }, (I) => !I.pswStuck), job('Replace the safety valve', 'sv', 60 * MIN, (I) => { I.svStuck = 0; }, (I) => !I.svStuck)];
    const stop = act('Stop the burner (boiler Off)', (I) => { I.sys = 'off'; return 'Burner off.'; }, (I) => I.sys === 'off');
    U.steam.view.fix = (I, k) => {
      if (k === 'dead') return [act('Isolate the boiler and make the area safe', (I) => { I.sys = 'off'; return 'Isolated. ' + (I.dead === 'vessel' ? 'Report to the HSE (RIDDOR): this is a dangerous occurrence.' : 'Do not add water to hot tubes.'); }, (I) => I.sys === 'off' || !I.dead), ...safety, job(I.dead === 'vessel' ? 'Boiler replaced and inspected' : 'Boiler re-tubed and inspected', 'rebuild', 600 * MIN, (I) => { Object.assign(I, { dead: '', tubeT: 150, P: 0, lvl: 50, lock: '', lw2: 0 }); }, (I) => !I.dead, (I) => (I.sys !== 'off' ? 'Refused: isolate it first.' : '')), act('Return to service', (I) => { if (I.dead) return 'Refused: not repaired.'; if (I.lwcoFail || I.svStuck || I.pswStuck) return 'Refused: the insurer will not sign it off with a failed safety device.'; I.sys = 'auto'; I.fpm = 'auto'; return 'Back in service.'; }, (I) => I.sys === 'auto' && !I.dead)];
      if (k === 'op' || k === 'sv') return [stop, ...safety, act('Wait for the pressure to fall', (I) => (I.P < 9.5 ? 'Pressure normal.' : f1(I.P) + ' bar.'), (I) => I.P < 9.5 && I.svQ <= 0), act('Restart the boiler', (I) => { if (I.pswStuck || I.svStuck) return 'Refused: replace the failed safety devices first.'; I.sys = 'auto'; return 'Restarted.'; }, (I) => I.sys === 'auto')];
      if (k === 'lock') return [look('Check the gas and the burner', (I) => (I.flameF ? 'The flame detector has failed.' : 'Gas and burner fine.')), job('Gas engineer repairs the burner', 'gas', 60 * MIN, (I) => { I.flameF = 0; }, (I) => !I.flameF), resetLock];
      if (k === 'lw2' || k === 'lw1' || k === 'fpf') return [...feed, ...(k === 'lw2' ? [resetLock] : [])];
      if (k === 'tube') return [stop, ...safety, ...feed];
      if (k === 'low') return [look('Why is there no steam?', (I) => (I.dead ? 'The boiler is damaged.' : I.lock ? 'It is locked out: open that alarm.' : I.sys === 'off' ? 'It is switched off.' : !I.r.power ? 'No power.' : I.lvl < 30 ? 'Low water is holding the burner off.' : 'It is firing and should recover.')), act('Enable the boiler and feed pump in Auto', (I) => { I.sys = 'auto'; I.fpm = 'auto'; return 'Done.'; }, (I) => I.sys === 'auto' && I.fpm === 'auto')];
      if (k === 'pwr') return power();
      if (k === 'man') return [act('Return the boiler and feed pump to Auto', (I) => { I.sys = 'auto'; I.fpm = 'auto'; return 'Done.'; }, (I) => I.sys === 'auto' && I.fpm === 'auto')];
      return [];
    };
  }

  /* =================== CRAC =================== */
  {
    const sens = [look('Compare the supply sensors with a probe', (I) => (I.drift ? 'They read 4 °C low: the CRACs think the air is colder than it is, so they cool too little.' : 'The sensors agree with the probe.')), job('Replace the supply sensors', 'sens', 20 * MIN, (I) => { I.drift = 0; }, (I) => !I.drift)];
    const chw = (I) => I.site ? [look('Check the chilled water', (I) => 'CHW ' + f1(I.r.chwT) + ' °C, ' + f1(I.r.flows[0] + I.r.flows[1]) + ' kg/s. Open the Chillers on the Connected site.')] : [act('Restore the chilled water supply', (I) => { I.sup.chwOn = 1; I.sup.chwT = Math.min(I.sup.chwT, 7); return 'Restored.'; }, (I) => I.sup.chwOn && I.sup.chwT <= 8)];
    const fanReset = (i) => act('Reset CRAC ' + (i + 1) + ' fan', (I) => { I.F[i].trip = 0; I.F[i].fail = ''; return 'Reset.'; }, (I) => !I.F[i].fail);
    U.crac.view.fix = (I, k) => {
      const i = +k.slice(-1);
      if (k === 'out') return [look('Is the room cool enough to restart?', (I) => 'Server inlet ' + f1(I.r.Tin) + ' °C. ' + (I.r.Tin > 27 ? 'No: restore the cooling first.' : 'Yes.')), act('Ask IT to restart the servers', (I) => { if (I.r.Tin > 27) return 'Refused: the inlet is ' + f1(I.r.Tin) + ' °C. They would shut down again.'; I.it = 1; I.shutT = 0; return 'IT are restarting the servers. Write an incident report.'; }, (I) => !!I.it)];
      if (k === 'hot') return [look('Trace the cause', (I) => { const c = []; I.F.forEach((f, j) => { if (f.fail) c.push('CRAC ' + (j + 1) + ' fan failed'); }); if (I.r.chwT > 12) c.push('chilled water ' + f1(I.r.chwT) + ' °C'); if (I.drift) c.push('supply sensors may be wrong'); if (I.filt[0] || I.filt[1]) c.push('a filter is blocked'); for (const a in I.acts) if (I.acts[a].stuck || I.acts[a].man) c.push('a valve is stuck or in Manual'); if (I.r.P > 90) c.push('IT load ' + Math.round(I.r.P) + ' kW is very high'); return c.length ? c.join(', ') + '.' : 'Nothing wrong now: it will recover.'; }), ...sens, ...chw(I)];
      if (k === 'lk') return [act('Isolate the leaking pipework', (I) => 'Valves shut on the leaking section. Lift the floor tile: water from a CRAC drain.'), job('Repair the leak and dry the floor void', 'leak', 30 * MIN, (I) => { I.leak = 0; I.leakT = 0; }, (I) => !I.leak)];
      if (k === 'chw') return chw(I);
      if (k === 'pwr') return power();
      if (/^f\d$/.test(k)) return [look('Check the fan', (I) => 'EC fan fault code: motor overcurrent. Isolator on.'), fanReset(i)];
      if (/^m\d$/.test(k)) return [act('Set CRAC ' + (i + 1) + ' to Auto', (I) => { I.mode[i] = 'auto'; return 'Done.'; }, (I) => I.mode[i] === 'auto')];
      if (/^fl\d$/.test(k)) return [job('Change the CRAC ' + (i + 1) + ' filters', 'filt' + i, 20 * MIN, (I) => { I.filt[i] = 0; }, (I) => !I.filt[i])];
      if (k.startsWith('v')) return restoreV(I, [k.slice(1)], 'valve actuator');
      return [];
    };
  }

  /* =================== PROCESS =================== */
  {
    const pumpReset = (i) => act('Reset pump ' + (i + 1), (I) => { const f = I.F[i]; if (f.fail === 'cav') return 'Refused: the pump is damaged by cavitation. It must be replaced.'; f.trip = 0; f.fail = ''; return 'Reset.'; }, (I) => !I.F[i].fail);
    const press = [look('Walk the loop: find the leak', (I) => (I.leak ? 'Found: a leaking joint under the equipment.' : 'No leak found.')), job('Repair the leak', 'leak', 30 * MIN, (I) => { I.leak = 0; }, (I) => !I.leak), job('Top the loop up to 2 bar', 'fill', 10 * MIN, (I) => { I.psys = 2; I.cavT = [0, 0]; }, (I) => I.psys >= 1.5, (I) => (I.leak ? 'Refused: repair the leak first, or the water just runs out again.' : ''))];
    const restart = act('Restart the lab equipment', (I) => { if (I.dead) return 'Refused: it is damaged.'; if (I.r.flow < 1.5) return 'Refused: no flow. The interlock will not allow it.'; if (I.Ts > 18) return 'Refused: the water is ' + f1(I.Ts) + ' °C. The interlock will not allow it.'; I.eqOn = 1; I.eqT = 0; return 'Equipment restarted. Tell the users.'; }, (I) => !!I.eqOn);
    const cool = (I) => [look('Why is the water warm?', (I) => [I.r.chwT > 12 ? 'chilled water ' + f1(I.r.chwT) + ' °C' : '', I.acts.v.stuck ? 'the CHW valve is stuck' : '', I.acts.v.man ? 'the CHW valve is in Manual' : '', I.foul ? 'the heat exchanger is fouled' : ''].filter(Boolean).join(', ') || 'Cooling is working: it will recover.'),
      job('Strip and clean the heat exchanger plates', 'phe', 120 * MIN, (I) => { I.foul = 0; }, (I) => !I.foul), ...restoreV(I, ['v'], 'valve actuator').slice(1),
      ...(I.site ? [] : [act('Restore the chilled water supply', (I) => { I.sup.chwOn = 1; I.sup.chwT = Math.min(I.sup.chwT, 7); return 'Restored.'; }, (I) => I.sup.chwOn && I.sup.chwT <= 8)])];
    U.process.view.fix = (I, k) => {
      const i = +k.slice(-1);
      if (k === 'dead') return [look('Test the equipment interlock', (I) => (I.ilFail ? 'It did not trip: the interlock has failed. That is why the equipment overheated.' : 'The interlock works.')), job('Repair the equipment interlock', 'il', 30 * MIN, (I) => { I.ilFail = 0; }, (I) => !I.ilFail), job('Equipment specialist repairs the equipment', 'eq', 480 * MIN, (I) => { I.dead = 0; I.eqOn = 0; I.Teq = 20; }, (I) => !I.dead), restart];
      if (k === 'eq') return [look('Why did it trip?', (I) => (I.r.flow < 1.5 ? 'No flow in the loop.' : I.Ts > 18 ? 'Water too warm (' + f1(I.Ts) + ' °C).' : 'The cause has cleared.')), restart];
      if (k === 'hot') return cool(I);
      if (k === 'flow') return [act('Set both pumps to Auto', (I) => { I.mode = ['auto', 'auto']; return 'Done.'; }, (I) => I.mode.every((x) => x === 'auto')), pumpReset(I.duty), pumpReset(1 - I.duty), ...press];
      if (k === 'psl') return press;
      if (k === 'chw') return cool(I).slice(0, 1).concat(I.site ? [] : cool(I).slice(-1));
      if (k === 'pwr') return power();
      if (/^f\d$/.test(k)) return I.F[i].fail === 'cav' ? [...press, job('Replace pump ' + (i + 1), 'pump' + i, 90 * MIN, (I) => { I.F[i].fail = ''; I.F[i].trip = 0; I.cavT[i] = 0; }, (I) => !I.F[i].fail, (I) => (I.psys < 1.3 ? 'Refused: fix the loop pressure first or the new pump cavitates too.' : ''))] : [look('Check the pump', (I) => 'Overload tripped. Motor tests fine.'), pumpReset(i)];
      if (k === 'man') return [act('Return the valve and pumps to Auto', (I) => { I.acts.v.man = 0; I.mode = ['auto', 'auto']; return 'Done.'; }, (I) => !I.acts.v.man && I.mode.every((x) => x === 'auto'))];
      return [];
    };
  }

  /* =================== CHEMICAL STORE =================== */
  {
    const fanReset = (i) => act('Reset fan ' + (i + 1), (I) => { I.F[i].trip = 0; I.F[i].fail = ''; I.F[i].proof = 0; return 'Reset.' + (I.guard || I.grille ? ' The air path is still blocked: it may fail again.' : ''); }, (I) => !I.F[i].fail);
    const path = [look('Check the air path', (I) => (I.guard ? 'The bird guard on the roof is blocked by a nest.' : I.grille ? 'The door grille is blocked by stored boxes.' : 'Air path clear.')), job('Clear the bird guard (roof access permit)', 'guard', 30 * MIN, (I) => { I.guard = 0; }, (I) => !I.guard), act('Clear the door grille', (I) => { I.grille = 0; return 'Boxes moved away from the grille.'; }, (I) => !I.grille)];
    const vap = [act('Evacuate the store: no switches, no phones', (I) => { I.evac = 1; return 'Area cleared and cordoned.'; }, (I) => !!I.evac), look('Find the source of the vapour', (I) => (I.spill ? 'A solvent container has been knocked over: there is a spill.' : 'No spill. Is the extract running?')), job('Spill team cleans up (breathing apparatus)', 'spill', 20 * MIN, (I) => { I.spill = 0; }, (I) => !I.spill), act('Wait for the vapour to clear', (I) => (I.L < 10 ? 'Below 10 % LEL.' : Math.round(I.L) + ' % LEL. Keep the extract running.'), (I) => I.L < 10)];
    addAlarms('extract', (I) => [['evacd', !!I.evac, 0, 'H', 'Chemical store closed: evacuated', ['store'], 'The store is cordoned off.', ['Vapour below 10 % LEL? Fire out?'], ['Hand it back when safe.']]]);
    U.extract.view.fix = (I, k) => {
      const i = +k.slice(-1);
      if (k === 'fire') return fireSteps({ burning: (I) => !!I.fire, out: (I) => { I.fire = 0; I.spill = 0; I.L = 5; }, why: (I) => 'The vapour reached 100 % LEL and found a spark. ' + (I.r.Q < 0.3 ? 'The extract was not working.' : 'The spill was too big.') });
      if (k === 'evacd') return [handBack({ no: (I) => (I.fire ? 'the fire is still burning.' : I.L > 10 ? 'vapour is ' + Math.round(I.L) + ' % LEL.' : '') })];
      if (k === 'l25' || k === 'l10') return vap;
      if (k === 'low') return path;
      if (k === 'none') return [act('Set both fans to Auto', (I) => { I.mode = ['auto', 'auto']; return 'Done.'; }, (I) => I.mode.every((x) => x === 'auto')), ...path, fanReset(0), fanReset(1)];
      if (k === 'detf') return [job('Replace the gas detector head', 'det', 30 * MIN, (I) => { I.detF = 0; }, (I) => !I.detF)];
      if (k === 'pwr') return power();
      if (/^f\d$/.test(k)) return [look('Why did it fail?', (I) => (I.F[i].fail === 'noflow' ? 'It ran but proved no airflow: check the air path.' : 'The motor tripped on overload.')), ...(I.F[i].fail === 'noflow' ? path : []), fanReset(i)];
      return [];
    };
  }

  /* =================== SMOKE CONTROL =================== */
  {
    const brigade = job('Call the fire brigade (999) and meet them', 'brigade', 10 * MIN, (I) => { I.fire = 0; I.ft = 0; return 'Fire brigade: the fire is out.'; }, (I) => !I.fire);
    const resetPanel = act('Silence and reset the fire alarm panel', (I) => { if (I.fire) return 'Refused: there is still a fire.'; if (I.extFire) return 'Refused: the panel still has an active fire input from elsewhere on site. Deal with that fire first.'; Object.assign(I, { alarm: 0, alarmSrc: '', detT: 0, out: 0, evacT: 0, caught: 0, Vs: 0 }); return 'Panel reset. The AHU restarts and the smoke fans stop.'; }, (I) => !I.alarm);
    U.smoke.view.fix = (I, k) => {
      if (k === 'fa') return [look('Find the fire on the panel', (I) => (I.fire ? 'Zone: corridor. Fire is about ' + Math.round(I.r.HRR) + ' kW.' : I.extFire || I.alarmSrc ? 'Source: ' + (I.alarmSrc || 'another zone') + '. Open that unit.' : 'No fire now.')), brigade, look('Check the cause and effect worked', (I) => 'AHU ' + (I.r.ahuRun ? 'STILL RUNNING' : 'stopped') + ', smoke extract ' + f1(I.r.Qx) + ' m³/s, stair ' + Math.round(I.r.dP) + ' Pa.'), resetPanel];
      if (k === 'fire') return [act('Operate the nearest manual call point', (I) => { I.alarm = 1; SIM.logMsg(I, 'Fire alarm: manual call point'); return 'Alarm raised.'; }, (I) => !!I.alarm), brigade];
      if (k === 'z' || k === 'caught') return [brigade, look('Tell the fire brigade', (I) => 'Tell them people may be in the smoke, and which route is smoke-logged.'), act('Wait for the smoke to clear', (I) => (I.r.z > 2 ? 'Clear.' : 'Clear height ' + f1(I.r.z) + ' m.'), (I) => I.r.z > 2 || !I.caught), act('Account for everyone at the assembly point', (I) => { if (I.fire) return 'Not yet: the fire is still burning.'; I.caught = 0; return 'Everyone accounted for. Report the incident.'; }, (I) => !I.caught)];
      if (k === 'sx') return [look('Check the smoke fan and damper', (I) => (I.sfF ? 'The smoke fan has failed.' : I.sdF ? 'The smoke damper is stuck shut.' : 'Both fine.')), job('Repair the smoke extract fan', 'sf', 60 * MIN, (I) => { I.sfF = 0; }, (I) => !I.sfF), job('Free the smoke damper', 'sd', 30 * MIN, (I) => { I.sdF = 0; }, (I) => !I.sdF), act('Set the fire fans to Auto', (I) => { I.smkM = 'auto'; I.prM = 'auto'; return 'Done.'; }, (I) => I.smkM === 'auto')];
      if (k === 'pr') return [job('Repair the pressurisation fan', 'pf', 60 * MIN, (I) => { I.pfF = 0; }, (I) => !I.pfF), act('Set the fire fans to Auto', (I) => { I.smkM = 'auto'; I.prM = 'auto'; return 'Done.'; }, (I) => I.prM === 'auto')];
      if (k === 'st') return [act('Close the stair door', (I) => { I.doorOpen = 0; return 'Closed.'; }, (I) => !I.doorOpen), job('Repair the pressurisation fan', 'pf', 60 * MIN, (I) => { I.pfF = 0; }, (I) => !I.pfF), act('Wait for the stair to clear', (I) => (I.stair < 5 ? 'Clear.' : Math.round(I.stair) + ' %.'), (I) => I.stair < 5)];
      if (k === 'df') return [look('Check the relief damper', (I) => (I.rdF ? 'Stuck shut: the pressure has nowhere to go.' : 'It moves.')), job('Free the relief damper', 'rd', 30 * MIN, (I) => { I.rdF = 0; }, (I) => !I.rdF)];
      if (k === 'ce') return [I.site ? look('Stop the AHU by hand', (I) => 'Open the AHU on the Connected site and switch it Off now.') : act('Stop the AHU by hand', (I) => { I.sup.ahu = 0; return 'AHU stopped.'; }, (I) => !I.r.ahuRun), job('Repair the fire alarm to AHU relay', 'ce', 30 * MIN, (I) => { I.ceF = 0; }, (I) => !I.ceF)];
      if (k === 'dt') return [job('Replace the smoke detector', 'det', 30 * MIN, (I) => { I.detF = 0; }, (I) => !I.detF)];
      if (k === 'dr') return [act('Remove the wedge and close the door', (I) => { I.doorOpen = 0; return 'Closed. Fire doors must never be wedged open.'; }, (I) => !I.doorOpen)];
      if (k === 'man') return [act('Set the fire fans to Auto', (I) => { I.smkM = 'auto'; I.prM = 'auto'; return 'Done.'; }, (I) => I.smkM === 'auto' && I.prM === 'auto')];
      return [];
    };
  }

  /* =================== GROUND SOURCE HEAT PUMPS =================== */
  {
    const hpReset = (i) => act('Reset heat pump ' + (i + 1), (I) => { const h = I.H[i]; if (h.dead) return 'Refused: the compressor or evaporator is destroyed.'; if (h.fail === 'lp' && I.charge < 0.6) return 'Refused: refrigerant charge too low.'; if (h.fail === 'flow' && I.r.loopF < 10) return 'Refused: still no ground loop flow.'; h.fail = ''; h.trip = 0; h.st = 'off'; return 'Reset. It restarts when needed.'; }, (I) => !I.H[i].fail);
    const pumpReset = (i) => act('Reset loop pump ' + (i + 1), (I) => { if (I.psys <= 1) return 'Refused: loop pressure is ' + f1(I.psys) + ' bar. It would stop again. Restore the pressure first.'; I.GP[i].trip = 0; I.GP[i].fail = ''; return 'Reset.'; }, (I) => !I.GP[i].fail);
    const press = [look('Walk the loop: find the leak', (I) => (I.leak ? 'Found: a leaking joint on a borehole header manifold.' : 'No leak found.') + (I.pzFail ? ' The pressurisation unit has failed too.' : '')), job('Repair the leak', 'leak', 45 * MIN, (I) => { I.leak = 0; }, (I) => !I.leak), job('Repair the pressurisation unit', 'pz', 30 * MIN, (I) => { I.pzFail = 0; }, (I) => !I.pzFail), job('Top the loop up to 2 bar', 'fill', 15 * MIN, (I) => { I.psys = 2; }, (I) => I.psys >= 1.5, (I) => (I.leak ? 'Refused: repair the leak first.' : ''))];
    const towers = [look('Check the cooling towers', (I) => (I.twF ? 'The tower fans are not running.' : I.acts.tv.stuck || I.pwrAct ? 'The tower valve does not open.' : 'Towers working.')), job('Repair the tower fans', 'tw', 60 * MIN, (I) => { I.twF = 0; }, (I) => !I.twF), ...restoreV(null, ['tv'], 'tower valve actuator').slice(1, 3)];
    const sens = [look('Compare the loop sensor with a probe', (I) => (I.drift ? 'The BMS reads 5 °C lower than the probe: the towers start late.' : 'The sensor agrees.')), job('Replace the loop temperature sensor', 'sens', 20 * MIN, (I) => { I.drift = 0; }, (I) => !I.drift)];
    U.gshp.view.fix = (I, k) => {
      const m = k.match(/^h(\d)([a-z]+)$/);
      if (k === 'off') return [act('Enable the heat pump plant', (I) => { I.sys = 'auto'; return 'Enabled.'; }, (I) => I.sys !== 'off')];
      if (k === 'pwr') return power();
      if (k === 'nohp') return [look('Why is each heat pump unavailable?', (I) => I.H.map((h, i) => 'HP ' + (i + 1) + ': ' + (h.dead ? 'destroyed' : h.fail ? 'tripped (' + h.fail + ')' : h.mode === 'off' ? 'Off' : 'available')).join('. ') + '. Open each one\'s alarm.'), act('Set all heat pumps to Auto', (I) => { I.H.forEach((h) => (h.mode = 'auto')); return 'Done.'; }, (I) => I.H.every((h) => h.mode === 'auto'))];
      if (k === 'noflow') return [act('Set both loop pumps to Auto', (I) => { I.gpm = ['auto', 'auto']; return 'Done.'; }, (I) => I.gpm.every((x) => x === 'auto')), ...press, pumpReset(I.gduty), pumpReset(1 - I.gduty)];
      if (k === 'lhot') return [...towers, ...sens, act('Wait for the loop to cool', (I) => (I.Tl < 30 ? 'Loop ' + f1(I.Tl) + ' °C: fine.' : 'Loop ' + f1(I.Tl) + ' °C. Keep the towers running.'), (I) => I.Tl < 32)];
      if (k === 'lcold') return [look('Why is the loop so cold?', (I) => (I.H.some((h) => h.mode === 'hand') ? 'A heat pump in Hand is pulling too much heat from the ground.' : 'Heavy heating from the ground in cold weather. The auto control will hold back; the boilers take more.')), act('Return the heat pumps to Auto', (I) => { I.H.forEach((h) => { if (h.mode === 'hand') h.mode = 'auto'; }); return 'Done.'; }, (I) => !I.H.some((h) => h.mode === 'hand')), act('Wait for the loop to recover', (I) => (I.Tl > 5 ? 'Recovered.' : f1(I.Tl) + ' °C.'), (I) => I.Tl >= 4)];
      if (k === 'psl') return press;
      if (k === 'gimb') return [look('Check the energy balance', (I) => 'Ground ' + f1(I.Tg) + ' °C. Right now ' + Math.round(I.r.Qg) + ' kW is going into the ground. In real life this is reviewed over months with the borefield monitoring.'), act('Use the towers more: start them at a lower loop temperature', (I) => { I.twOn = 1; return 'Towers forced on until the loop drops below 24 °C.'; })];
      if (k === 'tw') return towers;
      if (/^g\d$/.test(k)) { const i = +k[1]; return [look('Check the pump', (I) => (I.GP[i].fail === 'lp' ? 'It stopped on low loop pressure.' : 'Overload trip. Motor tests fine.')), ...(I.GP[i].fail === 'lp' ? press : []), pumpReset(i)]; }
      if (m) {
        const i = +m[1], f = m[2];
        if (f === 'trip') return [look('Read the heat pump controller', (I) => 'General compressor trip. Nothing wrong found.'), hpReset(i)];
        if (f === 'hp') return [look('Why was it condensing so hot?', (I) => (I.H[i].mode === 'hand' ? 'It was in Hand, heating water that was already hot.' : 'The water it was heating was too hot: heat pumps only reach about 55 to 57 °C.')), act('Return heat pump ' + (i + 1) + ' to Auto', (I) => { I.H[i].mode = 'auto'; return 'Done.'; }, (I) => I.H[i].mode === 'auto'), hpReset(i)];
        if (f === 'frz') return [look('Why did the evaporator get so cold?', (I) => (I.H[i].mode === 'hand' ? 'It was in Hand, pulling more heat than the ground loop could give.' : 'Cold source water and high load.')), act('Return heat pump ' + (i + 1) + ' to Auto', (I) => { I.H[i].mode = 'auto'; return 'Done.'; }, (I) => I.H[i].mode === 'auto'), hpReset(i)];
        if (f === 'flow') return [act('Set both loop pumps to Auto', (I) => { I.gpm = ['auto', 'auto']; return 'Done.'; }, (I) => I.gpm.every((x) => x === 'auto')), pumpReset(I.gduty), ...press, hpReset(i)];
        if (f === 'lp') return [job('Refrigeration engineer repairs the leak and recharges', 'ref', 180 * MIN, (I) => { I.refLeak = 0; I.charge = 1; }, (I) => I.charge > 0.95 && !I.refLeak), hpReset(i)];
        if (f === 'dead') return [act('Isolate heat pump ' + (i + 1), (I) => { I.H[i].mode = 'off'; return 'Isolated.'; }, (I) => I.H[i].mode === 'off' || !I.H[i].dead),
          look('Test the safety cut-outs', (I) => (I.hpFail ? 'The high-pressure cut-outs did not trip.' : 'HP cut-outs OK.') + ' ' + (I.frzFail ? 'Freeze protection did not act.' : 'Freeze protection OK.')),
          job('Replace the high-pressure cut-outs', 'hpc', 30 * MIN, (I) => { I.hpFail = 0; }, (I) => !I.hpFail), job('Replace the freeze protection', 'frz', 30 * MIN, (I) => { I.frzFail = 0; }, (I) => !I.frzFail),
          job('Contractor replaces the compressor / evaporator', 'rep' + i, 480 * MIN, (I) => { Object.assign(I.H[i], { dead: 0, fail: '', st: 'off', burnT: 0, hiT: 0 }); }, (I) => !I.H[i].dead, (I) => (I.H[i].mode !== 'off' ? 'Refused: isolate it first.' : '')),
          act('Return heat pump ' + (i + 1) + ' to Auto', (I) => { if (I.H[i].dead) return 'Refused: not repaired yet.'; I.H[i].mode = 'auto'; return 'Back in service.'; }, (I) => I.H[i].mode === 'auto' && !I.H[i].dead)];
      }
      if (k === 'man') return [act('Return heat pumps, pumps and valve to Auto', (I) => { I.H.forEach((h) => { if (!h.dead) h.mode = 'auto'; }); I.gpm = I.gpm.map((x) => (x === 'hand' ? 'auto' : x)); I.acts.tv.man = 0; return 'Done.'; }, (I) => !I.H.some((h) => h.mode === 'hand') && !I.gpm.includes('hand') && !I.acts.tv.man)];
      if (k === 'distv') return restoreV(I, ['tv'], 'tower valve actuator');
      return [];
    };
  }

  /* =================== POWER AND GENERATOR =================== */
  {
    const reset = act('Reset the generator fault', (I) => { if (I.gst !== 'fault') return 'No fault to reset.'; if (I.fail === 'nostart' && I.battF) { I.gst = 'standby'; I.fail = ''; I.attempts = 0; return 'Reset, but the battery is still faulty: it will fail again.'; } if (I.fail === 'fuel' && I.fuel < 50) return 'Refused: no fuel. Get a delivery first.'; if (I.fail === 'temp' && (I.coolF || I.Te > 90)) return 'Refused: fix the radiator fan and let the engine cool first.'; I.gst = 'standby'; I.fail = ''; I.attempts = 0; I.ovT = 0; return 'Reset. If mains is still off it will start again now.'; }, (I) => I.gst !== 'fault');
    const batt = [look('Check the start battery and charger', (I) => f1(I.battV) + ' V. ' + (I.battF ? 'The battery is faulty: it cannot hold its charge.' : 'Battery fine.')), job('Replace the start batteries', 'batt', 20 * MIN, (I) => { I.battF = 0; I.battV = 26; }, (I) => !I.battF)];
    const fuel = [look('Check the fuel', (I) => Math.round(I.fuel) + ' L. ' + (I.fuelLeak ? 'Diesel is leaking from a fuel line: there is a spill in the bund.' : '')), job('Repair the fuel leak and clean up the spill', 'fleak', 45 * MIN, (I) => { I.fuelLeak = 0; }, (I) => !I.fuelLeak), job('Emergency fuel delivery', 'fuel', 60 * MIN, (I) => { I.fuel = 2000; }, (I) => I.fuel > 1500)];
    U.power.view.fix = (I, k) => {
      if (k === 'mf') return [look('Check the generator took the load', (I) => (I.r.gen ? 'Yes: the essential board is on the generator. Check each essential system restarted.' : 'NO: ' + (I.gst === 'run' ? 'the generator runs but the ATS did not transfer.' : I.gst === 'fault' ? 'the generator has a fault.' : I.gmode === 'off' ? 'the generator is switched Off.' : 'it is still starting.'))), job('Network operator restores the mains supply', 'mains', 20 * MIN, (I) => { I.dno = 1; }, (I) => !!I.dno)];
      if (k === 'gns') return [...batt, reset];
      if (k === 'gfu' || k === 'fl') return [...fuel, ...(k === 'gfu' ? [reset] : [])];
      if (k === 'gte') return [look('Check the radiator', (I) => (I.coolF ? 'The radiator fan is not turning: belt or motor.' : 'Radiator fine.')), job('Repair the radiator fan', 'rad', 45 * MIN, (I) => { I.coolF = 0; }, (I) => !I.coolF), act('Wait for the engine to cool', (I) => (I.Te < 90 ? 'Cool.' : Math.round(I.Te) + ' °C.'), (I) => I.Te < 90), reset];
      if (k === 'gov') return [act('Shed non-critical load', (I) => { I.shed = 1; return 'Non-critical loads switched off.'; }, (I) => !!I.shed), reset];
      if (k === 'ats') return [act('Transfer by hand at the ATS', (I) => { if (I.gst !== 'run') return 'Nothing to transfer.'; I.gst = 'onload'; return 'Transferred by hand. Essential board live.'; }, (I) => I.gst !== 'run'), job('Repair the ATS controller', 'atsr', 60 * MIN, (I) => { I.atsF = 0; }, (I) => !I.atsF)];
      if (k === 'ess') return [look('Why is the essential board dead?', (I) => (!I.dno ? 'Mains is off and the generator is not supplying: ' + (I.gst === 'fault' ? 'it has a fault.' : I.gst === 'run' ? 'the ATS did not transfer.' : I.gmode === 'off' ? 'it is switched Off.' : 'it is starting.') : 'Transfer in progress.')), act('Set the generator to Auto', (I) => { I.gmode = 'auto'; return 'Done.'; }, (I) => I.gmode !== 'off'), reset];
      if (k === 'bl') return batt;
      if (k === 'off' || k === 'tst') return [act('Return the generator to Auto', (I) => { I.gmode = 'auto'; return 'In Auto: it will start by itself on a mains failure.'; }, (I) => I.gmode === 'auto')];
      return [];
    };
  }

  /* =================== OFFICE FLOOR =================== */
  {
    const handheld = (i) => look('Measure the room with a handheld thermometer', (I) => { const z = I.Z[i], s = I.flt; const bms = i === 0 && s.s0 ? z.T + 3 : i === 2 && s.s2 ? 15 : i === 4 && s.s4 ? -40 : z.T; return 'Handheld ' + f1(z.T) + ' °C, BMS ' + (bms < -20 ? 'out of range' : f1(bms) + ' °C') + '. ' + (Math.abs(bms - z.T) > 1 ? 'They disagree: the SENSOR is wrong.' : 'They agree: the sensor is fine, so look at the plant.'); });
    const fixS = (i, key, name) => job('Replace the ' + name + ' sensor', 'sens' + i, 20 * MIN, (I) => { I.flt[key] = 0; }, (I) => !I.flt[key]);
    const fanReset = act('Reset the office AHU fan', (I) => { I.fan.trip = 0; I.fan.fail = ''; I.fanTrip = 0; return 'Reset.'; }, (I) => !I.fan.fail);
    const cause = (i) => look('Check the zone equipment', (I) => { const F = I.flt, c = []; if (!I.fan.en) c.push('the office AHU fan is not running'); if (i === 0 && F.vav0) c.push('VAV 1 damper is stuck'); if (i === 1 && F.vav1fs) c.push('VAV 2 flow sensor reads low'); if (i === 1 && F.rad1) c.push('radiator 2 valve is stuck'); if (i === 2 && F.fcu2fan) c.push('FCU 1 fan is not running'); if (i === 4 && F.cav) c.push('CAV regulator is stuck open'); if (I.pwrAct) c.push('no 24 V to the actuators'); return c.length ? 'Found: ' + c.join(', ') + '.' : 'Equipment working. Compare the sensor with a handheld thermometer.'; });
    const fixes = (i) => [...(i === 0 ? [job('Free or replace VAV 1 damper actuator', 'vav0', 30 * MIN, (I) => { I.flt.vav0 = 0; I.acts.v0.stuck = 0; }, (I) => !I.flt.vav0)] : []), ...(i === 1 ? [job('Clean the VAV 2 velocity probe and recommission', 'vav1', 30 * MIN, (I) => { I.flt.vav1fs = 0; }, (I) => !I.flt.vav1fs), job('Free radiator 2 valve', 'rad1', 20 * MIN, (I) => { I.flt.rad1 = 0; I.acts.r1.stuck = 0; }, (I) => !I.flt.rad1)] : []), ...(i === 2 ? [job('Repair the FCU 1 fan (motor and capacitor)', 'fcuf', 45 * MIN, (I) => { I.flt.fcu2fan = 0; }, (I) => !I.flt.fcu2fan)] : []), ...(i === 4 ? [job('Repair the CAV regulator', 'cav', 30 * MIN, (I) => { I.flt.cav = 0; }, (I) => !I.flt.cav)] : [])];
    const sens = (i) => (i === 0 ? [fixS(0, 's0', 'zone 1')] : i === 2 ? [fixS(2, 's2', 'office 3')] : i === 4 ? [fixS(4, 's4', 'meeting room')] : []);
    const wait = (i) => act('Wait for the room to settle', (I) => (Math.abs(I.Z[i].T - I.sp) < 2 ? 'Comfortable: ' + f1(I.Z[i].T) + ' °C.' : f1(I.Z[i].T) + ' °C. Give it time.'), (I) => I.Z[i].T < 25 && I.Z[i].T > 19);
    U.office.view.fix = (I, k) => {
      const i = +k.slice(-1);
      if (k === 'off') return [act('Set the office plant to Auto', (I) => { I.mode = 'auto'; return 'Done.'; }, (I) => I.mode !== 'off')];
      if (k === 'pwr') return power();
      if (k === 'fan') return [look('Read the VSD fault code', (I) => 'Overcurrent trip. Motor tests fine.'), fanReset];
      if (k === 'sta' || k === 'filt') return [job('Change the office AHU filters', 'filt', 30 * MIN, (I) => { I.filt = 0; I.L = 0.2; }, (I) => I.L < 2), ...(k === 'sta' ? [fanReset] : [])];
      if (k === 'sat') return [look('Check the coils and their supplies', (I) => 'Mixed ' + f1(I.r.Tmix) + ' °C, supply ' + f1(I.r.Tsa) + ' °C. Chilled water ' + f1(I.r.chwT) + ' °C, heating water ' + f1(I.r.lthwT) + ' °C.' + (I.site ? ' If the water is wrong, check the chillers and boilers.' : ''))];
      if (/^sf\d$/.test(k)) return [handheld(i), ...sens(i), wait(i)];
      if (/^(hi|lo|cp)\d$/.test(k)) return [handheld(i), cause(i), ...sens(i), ...fixes(i), ...(k.startsWith('cp') || !I.fan.fail ? [] : [fanReset]), wait(i)];
      if (/^vf\d$/.test(k)) return [cause(i), ...fixes(i), ...restoreV(I, ['v' + i], 'damper actuator').slice(0, 2)];
      if (/^tr\d$/.test(k)) return [look('Check the condensate pump', (I) => (I.flt.fcu3cp ? 'The condensate pump has failed: the float switch is up but the pump does not run.' : 'Pump running.')), job('Replace the FCU condensate pump and dry the ceiling', 'cp', 40 * MIN, (I) => { I.flt.fcu3cp = 0; }, (I) => !I.flt.fcu3cp), act('Wait for the tray to drain', (I) => (I.Z[i].tray < 80 ? 'Drained.' : Math.round(I.Z[i].tray) + ' %.'), (I) => I.Z[i].tray < 80)];
      if (k === 'ff2') return [job('Repair the FCU 1 fan (motor and capacitor)', 'fcuf', 45 * MIN, (I) => { I.flt.fcu2fan = 0; }, (I) => !I.flt.fcu2fan)];
      if (k === 'man') return [act('Return everything to Auto', (I) => { if (I.mode === 'hand') I.mode = 'auto'; for (const a in I.acts) I.acts[a].man = 0; return 'Done.'; }, (I) => Object.values(I.acts).every((a) => !a.man))];
      return [];
    };
  }

  /* =================== FOUL WATER PUMPING STATION =================== */
  {
    const permit = act('Make safe: isolate the pump and get a confined-space permit', (I) => 'Pump isolated and locked off. Gas monitor on, top-man in place. Never enter the wet well alone.');
    const pumpReset = (i) => act('Reset pump ' + (i + 1), (I) => { const p = I.P[i]; if (I.dmg[i]) return 'Refused: the pump is damaged. Replace it.'; if (I.rag[i]) { p.fail = ''; I.tripF[i] = 0; return 'Reset, but it is still ragged: it will trip again.'; } p.fail = ''; I.tripF[i] = 0; return 'Reset.'; }, (I) => !I.P[i].fail);
    const tanker = job('Call a tanker to pump out the well', 'tanker', 30 * MIN, (I) => { I.lvl = Math.max(20, I.lvl - 50); return 'Tanker removed the sewage.'; }, (I) => I.lvl < 75);
    const sensor = [look('Compare the level sensor with a dip measurement', (I) => (I.lsF ? 'The sensor reads 30 % but the well is at ' + Math.round(I.lvl) + ' %: it is stuck (fat build-up on the face).' : 'The sensor agrees.')), job('Clean or replace the level sensor', 'ls', 30 * MIN, (I) => { I.lsF = 0; }, (I) => !I.lsF), look('Test the high-level float', (I) => (I.hlF ? 'It does not operate: it is tangled in rags.' : 'It operates.')), job('Free or replace the high-level float', 'hlf', 30 * MIN, (I) => { I.hlF = 0; }, (I) => !I.hlF)];
    const rags = (i) => [permit, job('Lift pump ' + (i + 1) + ' and clear the rags', 'rag' + i, 45 * MIN, (I) => { I.rag[i] = 0; }, (I) => !I.rag[i]), pumpReset(i)];
    U.foul.view.fix = (I, k) => {
      const i = +k.slice(-1);
      if (k === 'ov') return [tanker, ...sensor, act('Get the pumps running in Auto', (I) => { I.mode = ['auto', 'auto']; return 'Done.'; }, (I) => I.mode.every((m) => m === 'auto')), job('Specialist clean-up and disinfection of the basement', 'clean', 60 * MIN, (I) => { I.spill = 0; }, (I) => !I.spill)];
      if (k === 'hl') return [tanker, ...sensor, look('Check the pumps and rising main', (I) => I.P.map((p, j) => 'Pump ' + (j + 1) + ': ' + (p.fail || (I.rag[j] ? 'ragged' : 'OK'))).join(', ') + (I.main ? '. The rising main is partly blocked.' : '.')), job('Jet the rising main', 'jet', 90 * MIN, (I) => { I.main = 0; }, (I) => !I.main)];
      if (k === 'lsd') return sensor;
      if (k === 'pwr') return power();
      if (k === 'none') return [act('Set both pumps to Auto', (I) => { I.mode = ['auto', 'auto']; return 'Done.'; }, (I) => I.mode.every((m) => m === 'auto')), pumpReset(0), pumpReset(1), tanker];
      if (/^p\d$/.test(k)) { const f = I.P[i].fail; if (f === 'dry') return [permit, look('Test the low-level cut-out', (I) => (I.llF ? 'It never stopped the pump: the float has failed.' : 'It works. Was the pump left in Hand?')), job('Replace the low-level cut-out', 'llf', 30 * MIN, (I) => { I.llF = 0; }, (I) => !I.llF), job('Replace pump ' + (i + 1), 'rep' + i, 120 * MIN, (I) => { I.dmg[i] = 0; I.P[i].fail = ''; I.tripF[i] = 0; }, (I) => !I.dmg[i]), act('Set pump ' + (i + 1) + ' to Auto', (I) => { I.mode[i] = 'auto'; return 'Done.'; }, (I) => I.mode[i] === 'auto')]; return I.rag[i] ? rags(i) : [look('Read the pump panel', (I) => 'Overload relay tripped. Insulation test fine.'), pumpReset(i)]; }
      if (/^ha\d$/.test(k)) return rags(i);
      if (/^m\d$/.test(k)) return [act('Set pump ' + (i + 1) + ' to Auto', (I) => { I.mode[i] = 'auto'; return 'Done.'; }, (I) => I.mode[i] === 'auto')];
      if (k === 'lf') return [look('Check the pumps and rising main', (I) => (I.rag.some(Boolean) ? 'A pump is ragged.' : I.main ? 'The rising main is partly blocked.' : 'Nothing found.')), ...rags(I.rag[1] ? 1 : 0).slice(1, 2), job('Jet the rising main', 'jet', 90 * MIN, (I) => { I.main = 0; }, (I) => !I.main)];
      if (k === 'bk') return [permit, job('Replace the non-return valve', 'nrv', 60 * MIN, (I) => { I.nrv = 0; }, (I) => !I.nrv)];
      return [];
    };
  }

  /* =================== CAT 5 BREAK TANK =================== */
  {
    const reset = (i) => act('Reset booster ' + (i + 1), (I) => { if (I.dmg[i]) return 'Refused: the pump is damaged.'; I.P[i].fail = ''; I.tripF[i] = 0; return 'Reset.'; }, (I) => !I.P[i].fail);
    const iv = [look('Check the float valve', (I) => (I.ivShut ? 'The float valve is seized shut: no water is entering.' : I.ivOpen ? 'The float valve is stuck open: the tank overfills.' : !I.r.mainsOn ? 'The valve is fine, but there is no mains water.' : 'Float valve working.')), job('Replace the float valve', 'iv', 30 * MIN, (I) => { I.ivShut = 0; I.ivOpen = 0; }, (I) => !I.ivShut && !I.ivOpen)];
    U.cat5.view.fix = (I, k) => {
      if (k === 'lp' || k === 'll') return [...iv, act('Set both boosters to Auto', (I) => { I.pm = ['auto', 'auto']; return 'Done.'; }, (I) => I.pm.every((m) => m === 'auto')), reset(0), reset(1), act('Wait for the tank to refill', (I) => (I.lvl > 40 ? 'Level ' + Math.round(I.lvl) + ' %.' : Math.round(I.lvl) + ' %. Wait.'), (I) => I.lvl > 40 && I.r.p > 2.5)];
      if (k === 'hp') return [act('Stop the boosters by hand', (I) => { I.pm = ['off', 'off']; return 'Stopped. Lab water is off until the sensor is fixed.'; }, (I) => I.r.p < 6), look('Check the pressure transducer', (I) => (I.ptF ? 'It reads 0 bar with a gauge showing ' + f1(I.r.p) + ' bar: failed.' : 'It agrees with the gauge.')), job('Replace the pressure transducer', 'pt', 20 * MIN, (I) => { I.ptF = 0; }, (I) => !I.ptF), act('Return the boosters to Auto', (I) => { if (I.ptF) return 'Refused: the sensor is still faulty.'; I.pm = ['auto', 'auto']; return 'Done.'; }, (I) => I.pm.every((m) => m === 'auto'))];
      if (k === 'ov') return iv;
      if (k === 'tw') return [look('Why is the stored water warm?', (I) => (I.lowUse ? 'Very little water is being drawn: it sits still and warms. ' : '') + (I.insF ? 'The tank insulation is damaged. ' : '') + 'Plant room ' + f1(I.r.Troom) + ' °C.'), act('Flush the outlets to turn the tank over (end low use)', (I) => { I.lowUse = 0; return 'Sentinel outlets flushed; normal draw-off restored.'; }, (I) => !I.lowUse), job('Repair the tank insulation', 'ins', 60 * MIN, (I) => { I.insF = 0; }, (I) => !I.insF), job('Water hygiene contractor: sample, clean and disinfect the tank', 'dis', 120 * MIN, (I) => { I.Tw = I.r.Tin; return 'Tank chlorinated, flushed and refilled with fresh mains water. Samples sent to the lab.'; }, (I) => I.Tw < 20)];
      if (k === 'pwr') return power();
      if (k === 'mn') return [look('Phone the water company', (I) => 'A burst main in the street. Ask lab users to save water and warn the lab managers: the break tank holds about ' + Math.round((I.lvl * 30) / 1.2 / 360) / 10 + ' hours of normal use.'), job('Water company repairs the main', 'main', 60 * MIN, (I) => { I.sup.mainsOn = 1; I.mainsBack = 1; return 'Supply restored. Flush the outlets nearest the tank before use.'; }, (I) => !!I.r.mainsOn)];
      if (/^p\d$/.test(k)) { const i = +k[1]; return I.P[i].fail === 'dry' ? [look('Test the low-level cut-out', (I) => (I.llF ? 'It never stopped the pump: failed.' : 'It works.')), job('Replace the low-level cut-out', 'll', 30 * MIN, (I) => { I.llF = 0; }, (I) => !I.llF), job('Replace booster ' + (i + 1), 'rep' + i, 90 * MIN, (I) => { I.dmg[i] = 0; I.P[i].fail = ''; }, (I) => !I.dmg[i])] : [look('Read the pump controller', (I) => 'Overcurrent trip. Motor tests fine.'), reset(i)]; }
      if (/^m\d$/.test(k)) { const i = +k[1]; return [act('Set booster ' + (i + 1) + ' to Auto', (I) => { I.pm[i] = 'auto'; return 'Done.'; }, (I) => I.pm[i] === 'auto')]; }
      return [];
    };
  }

  /* =================== RAINWATER HARVESTING =================== */
  {
    U.rain.view.fix = (I, k) => {
      if (k === 'wc' || k === 'top') return [look('Why is the header tank not filling?', (I) => (I.hsF ? 'The level switch reads 95 % but a dipstick shows ' + Math.round(I.hl) + ' %: the switch is stuck high, so nothing is asked to fill it. ' : '') + (I.lock ? 'The rain tank is too low to pump. ' : '') + (I.solF ? 'The mains top-up solenoid is stuck shut. ' : '') + (!I.r.mainsOn ? 'There is no mains water. ' : '') + (I.P.every((p) => p.fail) ? 'Both rain pumps have tripped.' : '')), job('Replace the header level switch', 'hs', 20 * MIN, (I) => { I.hsF = 0; }, (I) => !I.hsF), job('Replace the top-up solenoid valve', 'sol', 30 * MIN, (I) => { I.solF = 0; }, (I) => !I.solF), act('Reset the rain pumps', (I) => { I.P.forEach((p, i) => { p.fail = ''; I.tripF[i] = 0; }); I.pm = ['auto', 'auto']; return 'Reset.'; }, (I) => I.P.every((p) => !p.fail)), act('Wait for the header tank to refill', (I) => (I.hl > 20 ? 'Header ' + Math.round(I.hl) + ' %.' : 'Header ' + Math.round(I.hl) + ' %. Wait.'), (I) => I.hl > 20)];
      if (k === 'uv') return [job('Replace the UV lamp and clean the quartz sleeve', 'uv', 30 * MIN, (I) => { I.uvF = 0; }, (I) => !I.uvF)];
      if (k === 'fl') return [job('Clean the rainwater filter', 'filt', 30 * MIN, (I) => { I.filtF = 0; }, (I) => !I.filtF)];
      if (k === 'pwr') return power();
      if (/^p\d$/.test(k)) { const i = +k[1]; return [act('Reset rain pump ' + (i + 1), (I) => { I.P[i].fail = ''; I.tripF[i] = 0; return 'Reset.'; }, (I) => !I.P[i].fail)]; }
      return [];
    };
  }

  /* ---------- planned maintenance: hidden faults found only by testing ---------- */
  const P = (n, bad, l, secs, fix) => ({ n, bad, fix: job(l, 'ppm-' + n, secs * MIN, fix, (I) => !bad(I)) });
  const stuck = (k, name) => P(name + ' actuator seized', (I) => !!I.acts[k].stuck, 'Free or replace the ' + name.toLowerCase() + ' actuator', 20, (I) => { I.acts[k].stuck = 0; });
  const v24 = P('24 V actuator supply fuse blown', (I) => !!I.pwrAct, 'Replace the 24 V fuse', 5, (I) => { I.pwrAct = 0; });
  U.strobic.view.ppm = (I) => [stuck('f0', 'Fan 1 damper'), stuck('f1', 'Fan 2 damper'), stuck('ris', 'Riser damper'), stuck('byp', 'Bypass damper'), v24,
    P('Plenum pressure sensor out of calibration', (I) => !!(I.drift || I.sfail), 'Recalibrate or replace the pressure sensor', 20, (I) => { I.drift = 0; I.sfail = 0; }),
    P('High-static safety switch does not trip', (I) => !!I.hsFail, 'Replace the high-static switch', 30, (I) => { I.hsFail = 0; }),
    P('Motor overload relay does not trip', (I) => !!I.olFail, 'Replace the overload relays', 20, (I) => { I.olFail = 0; }),
    P('Supply air tracking not responding', (I) => !!I.supStuck, 'Repair the supply tracking', 20, (I) => { I.supStuck = 0; })];
  U.ahu.view.ppm = (I) => [P('Frost stat does not trip at 4 °C', (I) => !!I.frostFail, 'Replace the frost stat', 30, (I) => { I.frostFail = 0; }), stuck('fa', 'Fresh-air damper'), stuck('hv', 'Preheat valve'), stuck('cv', 'Cooling valve'), stuck('rv', 'Reheat valve'), stuck('hum', 'Humidifier valve'), v24,
    P('Supply air sensor reads 5 °C high', (I) => !!I.drift, 'Replace the supply air sensor', 20, (I) => { I.drift = 0; }),
    P('Condensate pump does not run', (I) => !!I.cpumpF, 'Replace the condensate pump', 30, (I) => { I.cpumpF = 0; }),
    P('Filters dirty', (I) => I.L > 2, 'Change the filters', 30, (I) => { I.filt = 0; I.L = 0.2; }),
    P('Fan belt worn or snapped', (I) => !!I.belt, 'Fit a new fan belt', 45, (I) => { I.belt = 0; })];
  ['chiller', 'boiler'].forEach((id) => { U[id].view.ppm = (I) => { const cool = I.kind === 'cool'; return [
    ...[0, 1].map((i) => P('Primary pump ' + (i + 1) + ' tripped', (I) => !!I.U[i].ppTrip, 'Reset and test primary pump ' + (i + 1), 10, (I) => { I.U[i].ppTrip = 0; })),
    P('Flow switches do not prove flow', (I) => !!I.fsFail, 'Replace the flow switches', 20, (I) => { I.fsFail = 0; }),
    P('Flow temperature sensor failed', (I) => !!I.drift, 'Replace the temperature sensor', 20, (I) => { I.drift = 0; }),
    P('Index dP sensor failed', (I) => !!I.dpFail, 'Replace the dP sensor', 20, (I) => { I.dpFail = 0; }),
    ...(cool ? [P('Condenser fans not running', (I) => !!I.condF, 'Repair the condenser fans', 60, (I) => { I.condF = 0; }), P('Refrigerant leak', (I) => !!I.refLeak || I.charge < 0.95, 'Repair the leak and recharge', 180, (I) => { I.refLeak = 0; I.charge = 1; }), P('Freeze protection does not act', (I) => !!I.frzFail, 'Replace the freeze protection', 30, (I) => { I.frzFail = 0; })]
      : [...[0, 1].map((i) => P('Boiler ' + (i + 1) + ' flame detector faulty', (I) => !!I.U[i].flameF, 'Gas engineer repairs boiler ' + (i + 1) + ' burner', 60, (I) => { I.U[i].flameF = 0; })), P('Gas supply valve shut', (I) => !!I.gasOff, 'Gas engineer restores the supply', 60, (I) => { I.gasOff = 0; }), P('Water leak in the system', (I) => !!I.leakF, 'Repair the leak', 45, (I) => { I.leakF = 0; }), P('Pressurisation unit not working', (I) => !!I.pzFail, 'Repair the pressurisation unit', 30, (I) => { I.pzFail = 0; }), P('High-limit thermostat does not trip', (I) => !!I.hlFail, 'Replace the high-limit thermostat', 30, (I) => { I.hlFail = 0; })]),
    ...Object.keys(I.acts).map((k) => stuck(k, I.C.loads.find((l) => l.id === k).name + ' valve'))]; }; });
  U.steam.view.ppm = (I) => [P('Low-water cut-outs do not trip (blowdown test)', (I) => !!I.lwcoFail, 'Replace the low-water cut-outs', 60, (I) => { I.lwcoFail = 0; }), P('Pressure switch stuck on', (I) => !!I.pswStuck, 'Replace the pressure switch', 30, (I) => { I.pswStuck = 0; }), P('Safety valve stuck shut (lift test)', (I) => !!I.svStuck, 'Replace the safety valve', 60, (I) => { I.svStuck = 0; }), P('Burner flame detector faulty', (I) => !!I.flameF, 'Gas engineer repairs the burner', 60, (I) => { I.flameF = 0; }), P('Feed pump faulty', (I) => !!I.fpFail, 'Repair the feed pump', 45, (I) => { I.fpFail = 0; }), P('Feed tank make-up valve shut', (I) => !!I.tankEmpty, 'Open and repair the make-up valve', 15, (I) => { I.tankEmpty = 0; })];
  U.crac.view.ppm = (I) => [P('Supply sensors read 4 °C low', (I) => !!I.drift, 'Replace the supply sensors', 20, (I) => { I.drift = 0; }), stuck('v0', 'CRAC 1 valve'), stuck('v1', 'CRAC 2 valve'), v24, ...[0, 1].map((i) => P('CRAC ' + (i + 1) + ' filters dirty', (I) => !!I.filt[i], 'Change the CRAC ' + (i + 1) + ' filters', 20, (I) => { I.filt[i] = 0; }))];
  U.process.view.ppm = (I) => [P('Equipment interlock does not trip', (I) => !!I.ilFail, 'Repair the equipment interlock', 30, (I) => { I.ilFail = 0; }), P('Heat exchanger plates fouled', (I) => !!I.foul, 'Strip and clean the heat exchanger', 120, (I) => { I.foul = 0; }), stuck('v', 'CHW valve'), v24, P('Small leak in the loop', (I) => !!I.leak, 'Repair the leak', 30, (I) => { I.leak = 0; })];
  U.extract.view.ppm = (I) => [P('Gas detector fails its bump test', (I) => !!I.detF, 'Replace the gas detector head', 30, (I) => { I.detF = 0; }), stuck('d0', 'Fan 1 damper'), stuck('d1', 'Fan 2 damper'), P('Bird guard partly blocked', (I) => !!I.guard, 'Clear the bird guard', 30, (I) => { I.guard = 0; }), P('Door grille blocked', (I) => !!I.grille, 'Clear the door grille', 5, (I) => { I.grille = 0; })];
  U.gshp.view.ppm = (I) => [...[0, 1, 2].map((i) => P('Heat pump ' + (i + 1) + ' tripped', (I) => !!I.H[i].trip, 'Reset and test heat pump ' + (i + 1), 10, (I) => { I.H[i].trip = 0; I.H[i].fail = ''; })), ...[0, 1].map((i) => P('Loop pump ' + (i + 1) + ' tripped', (I) => !!I.GP[i].trip, 'Reset and test loop pump ' + (i + 1), 10, (I) => { I.GP[i].trip = 0; I.GP[i].fail = ''; })),
    P('Cooling tower fans not running', (I) => !!I.twF, 'Repair the tower fans', 60, (I) => { I.twF = 0; }), stuck('tv', 'Tower valve'), v24, P('Leak on the ground loop', (I) => !!I.leak, 'Repair the leak', 45, (I) => { I.leak = 0; }), P('Pressurisation unit not working', (I) => !!I.pzFail, 'Repair the pressurisation unit', 30, (I) => { I.pzFail = 0; }),
    P('Refrigerant leak', (I) => !!I.refLeak || I.charge < 0.95, 'Repair the leak and recharge', 180, (I) => { I.refLeak = 0; I.charge = 1; }), P('Loop temperature sensor reads 5 °C low', (I) => !!I.drift, 'Replace the loop sensor', 20, (I) => { I.drift = 0; }),
    P('High-pressure cut-outs do not trip', (I) => !!I.hpFail, 'Replace the high-pressure cut-outs', 30, (I) => { I.hpFail = 0; }), P('Freeze protection does not act', (I) => !!I.frzFail, 'Replace the freeze protection', 30, (I) => { I.frzFail = 0; })];
  U.power.view.ppm = (I) => [P('Start battery cannot hold charge', (I) => !!I.battF, 'Replace the start batteries', 20, (I) => { I.battF = 0; I.battV = 26; }), P('Radiator fan not running', (I) => !!I.coolF, 'Repair the radiator fan', 45, (I) => { I.coolF = 0; }), P('ATS does not transfer (test)', (I) => !!I.atsF, 'Repair the ATS controller', 60, (I) => { I.atsF = 0; }), P('Fuel leak in the bund', (I) => !!I.fuelLeak, 'Repair the fuel leak', 45, (I) => { I.fuelLeak = 0; }), P('Fuel below 50 %', (I) => I.fuel < 1000, 'Fuel delivery', 60, (I) => { I.fuel = 2000; }), P('Generator left in Off', (I) => I.gmode === 'off', 'Return the generator to Auto', 1, (I) => { I.gmode = 'auto'; })];
  U.office.view.ppm = (I) => [P('Zone 1 sensor out of calibration', (I) => !!I.flt.s0, 'Replace the zone 1 sensor', 20, (I) => { I.flt.s0 = 0; }), P('Office 3 sensor faulty', (I) => !!I.flt.s2, 'Replace the office 3 sensor', 20, (I) => { I.flt.s2 = 0; }), P('Meeting room sensor wiring', (I) => !!I.flt.s4, 'Rewire the meeting room sensor', 20, (I) => { I.flt.s4 = 0; }), P('VAV 1 damper actuator seized', (I) => !!I.flt.vav0, 'Free the VAV 1 actuator', 30, (I) => { I.flt.vav0 = 0; I.acts.v0.stuck = 0; }), P('VAV 2 velocity probe blocked', (I) => !!I.flt.vav1fs, 'Clean the VAV 2 probe', 30, (I) => { I.flt.vav1fs = 0; }), P('FCU 1 fan faulty', (I) => !!I.flt.fcu2fan, 'Repair the FCU 1 fan', 45, (I) => { I.flt.fcu2fan = 0; }), P('FCU 2 condensate pump faulty', (I) => !!I.flt.fcu3cp, 'Replace the FCU 2 condensate pump', 40, (I) => { I.flt.fcu3cp = 0; }), P('CAV regulator stuck', (I) => !!I.flt.cav, 'Repair the CAV regulator', 30, (I) => { I.flt.cav = 0; }), P('Radiator 2 valve seized', (I) => !!I.flt.rad1, 'Free radiator 2 valve', 20, (I) => { I.flt.rad1 = 0; I.acts.r1.stuck = 0; }), P('Office AHU filters dirty', (I) => I.L > 2, 'Change the filters', 30, (I) => { I.filt = 0; I.L = 0.2; }), v24];
  U.foul.view.ppm = (I) => [...[0, 1].map((i) => P('Pump ' + (i + 1) + ' ragged', (I) => !!I.rag[i], 'Lift and de-rag pump ' + (i + 1), 45, (I) => { I.rag[i] = 0; })), P('Pump 2 tripped', (I) => !!I.tripF[1], 'Reset and test pump 2', 10, (I) => { I.tripF[1] = 0; I.P[1].fail = ''; }), P('Level sensor fouled', (I) => !!I.lsF, 'Clean the level sensor', 30, (I) => { I.lsF = 0; }), P('High-level float does not operate', (I) => !!I.hlF, 'Free the high-level float', 30, (I) => { I.hlF = 0; }), P('Low-level cut-out does not operate', (I) => !!I.llF, 'Replace the low-level cut-out', 30, (I) => { I.llF = 0; }), P('Non-return valve passing', (I) => !!I.nrv, 'Replace the non-return valve', 60, (I) => { I.nrv = 0; }), P('Rising main silted', (I) => !!I.main, 'Jet the rising main', 90, (I) => { I.main = 0; })];
  U.cat5.view.ppm = (I) => [P('Air gap bridged by a hose (fluid category 5 breach)', (I) => !!I.gapF, 'Remove the hose and restore the Type AB air gap', 10, (I) => { I.gapF = 0; }), P('Tank insulation damaged', (I) => !!I.insF, 'Repair the tank insulation', 60, (I) => { I.insF = 0; }), P('Low-level cut-out does not operate', (I) => !!I.llF, 'Replace the low-level cut-out', 30, (I) => { I.llF = 0; }), P('Pressure transducer out of calibration', (I) => !!I.ptF, 'Replace the pressure transducer', 20, (I) => { I.ptF = 0; }), P('Float valve sticking', (I) => !!(I.ivShut || I.ivOpen), 'Replace the float valve', 30, (I) => { I.ivShut = 0; I.ivOpen = 0; }), P('Booster 1 tripped', (I) => !!I.tripF[0], 'Reset and test booster 1', 10, (I) => { I.tripF[0] = 0; I.P[0].fail = ''; })];
  U.rain.view.ppm = (I) => [P('UV lamp past its life', (I) => !!I.uvF, 'Replace the UV lamp', 30, (I) => { I.uvF = 0; }), P('Filter blocked with leaves', (I) => !!I.filtF, 'Clean the filter', 30, (I) => { I.filtF = 0; }), P('Top-up solenoid sticking', (I) => !!I.solF, 'Replace the solenoid', 30, (I) => { I.solF = 0; }), P('Header level switch sticking', (I) => !!I.hsF, 'Replace the level switch', 20, (I) => { I.hsF = 0; }), P('Rain pump 1 tripped', (I) => !!I.tripF[0], 'Reset and test pump 1', 10, (I) => { I.tripF[0] = 0; I.P[0].fail = ''; })];
  U.smoke.view.ppm = (I) => [P('Smoke extract fan fails its weekly test', (I) => !!I.sfF, 'Repair the smoke extract fan', 60, (I) => { I.sfF = 0; }), P('Smoke damper does not open', (I) => !!I.sdF, 'Free the smoke damper', 30, (I) => { I.sdF = 0; }), P('Pressurisation fan does not start', (I) => !!I.pfF, 'Repair the pressurisation fan', 60, (I) => { I.pfF = 0; }), P('Relief damper stuck shut', (I) => !!I.rdF, 'Free the relief damper', 30, (I) => { I.rdF = 0; }), P('Smoke detector fails its test', (I) => !!I.detF, 'Replace the smoke detector', 30, (I) => { I.detF = 0; }), P('Fire alarm to AHU relay does not operate', (I) => !!I.ceF, 'Repair the C&E relay', 30, (I) => { I.ceF = 0; }), P('Stair door wedged open', (I) => !!I.doorOpen, 'Remove the wedge', 1, (I) => { I.doorOpen = 0; })];

  /* ---------- default: which steps a view shows for an alarm ---------- */
  SIM.stepsFor = (def, I, a) => {
    if (def.view.fixFor) return def.view.fixFor(I, a);
    return { I, steps: def.view.fix ? def.view.fix(I, a[0]) : [] };
  };
})();
