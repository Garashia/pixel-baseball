'use strict';
// Pixel Baseball v2.1 — commit 7c9d60d55192a9e79769b8c51151f5411a097124
// node tests/base-runners.test.cjs [pixel_baseball.html]
// node tests/base-runners.test.cjs --html [pixel_baseball.html] [regression.html]
// No npm packages. Browser HTML embeds the same tests and the real game code.
function registerTests(test, makeGame, makeUI) {
  const DT = 1 / 120;
  const EMPTY = [false, false, false], FULL = [true, true, true];
  // Independent oracle: explicit table, not a copy of the game's chain logic.
  const cases = [
    ['none', [false,false,false], [[0,1]]],
    ['1B',   [true,false,false],  [[0,1],[1,2]]],
    ['2B',   [false,true,false],  [[0,1],[2,2]]],
    ['1B2B', [true,true,false],   [[0,1],[1,2],[2,3]]],
    ['3B',   [false,false,true],  [[0,1],[3,3]]],
    ['1B3B', [true,false,true],   [[0,1],[1,2],[3,3]]],
    ['2B3B', [false,true,true],   [[0,1],[2,2],[3,3]]],
    ['loaded', FULL,              [[0,1],[1,2],[2,3],[3,4]]],
  ];
  function equal(actual, expected, msg = '') {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw Error(`${msg}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  }
  function ok(condition, msg) { if (!condition) throw Error(msg); }
  function game({bases = EMPTY, outs = 0, runs = 0, diff = 0, loft = 0, auto = false} = {}) {
    const g = makeGame(() => 0.5);
    Object.assign(g.s, {outs, runs, diff, loft}); // fixture: no simulation result is injected
    g.setAuto(auto);
    place(g, bases);
    return g;
  }
  function place(g, bases) {
    bases.forEach((v, i) => equal(g.setBase(i, v), true, `setBase ${i}`));
  }
  function contact(g) {
    const bases=g.occupiedBases();
    g.action();
    equal(g.s.phase, 'pitch');
    equal(g.occupiedBases(),bases,'pitch preserves selected bases');
    const target = g.s.pitchDuration * .88;
    while (g.s.pitchT + DT < target) g.step(DT);
    g.step(target - g.s.pitchT); // exact timing, last fractional tick only
    g.action();
    equal(g.s.phase, 'live');
  }
  function finish(g, onStep = () => {}) {
    for (let i = 0; i < 1800 && g.s.phase === 'live'; i++) {
      g.step(DT);
      onStep(g.s);
    }
    equal(g.s.phase, 'result', 'play must terminate');
    ok(g.s.p.age <= 14 + DT + 1e-8, 'play time cap');
  }
  function noEdit(g) {
    equal(g.canEditBases(), false);
    const before = JSON.stringify([g.s.bases, g.s.p?.runners]);
    for (let i = 0; i < 3; i++) for (const v of [false, true]) {
      equal(g.setBase(i, v), false, 'editing locked');
    }
    equal(JSON.stringify([g.s.bases, g.s.p?.runners]), before, 'rejected edit is side-effect free');
  }
  function score(g, runs, outs, hits, bases, result) {
    equal([g.s.runs,g.s.outs,g.s.hits,g.s.errors,g.s.result], [runs,outs,hits,0,result], 'scoreboard');
    equal(g.s.bases, bases, 'result bases');
    equal(g.occupiedBases(), bases, 'result occupancy');
  }
  for (const [name, bases, pairs] of cases) {
    test(`layout/${name}: ready, pitch, origins, forced goals, result edit`, () => {
      const g = game();
      equal(g.canEditBases(), true);
      place(g, FULL); place(g, bases); // both checking and unchecking
      equal(g.occupiedBases(), bases);
      equal(g.s.bases, bases);
      equal([g.s.runs,g.s.outs,g.s.hits,g.s.strikes], [0,0,0,0]);
      contact(g);
      equal(g.occupiedBases(), bases, 'live initial occupancy');
      equal(g.s.p.runners.map(r => [r.origin,r.goal]), pairs, 'forced goals');
      equal(g.s.p.runners.map(r => [r.id,r.s,r.reached,r.forced,r.out,r.scored]),
        pairs.map(([origin, goal]) => [origin,origin,origin,goal,false,false]), 'runner initialization');
      noEdit(g);
      finish(g);
      equal(g.canEditBases(), true);
      const count = [g.s.runs,g.s.outs,g.s.hits,g.s.strikes];
      place(g, bases);
      equal(g.occupiedBases(), bases, 'editable again after play');
      equal([g.s.runs,g.s.outs,g.s.hits,g.s.strikes], count, 'editing cannot change scores');
    });
  }
  test('API/invalid indexes and occupancy snapshot isolation', () => {
    const g = game({bases:[true,false,true]});
    for (const index of [-1,3,1.5,NaN,Infinity,'1',null,undefined]) equal(g.setBase(index,true), false);
    const snapshot = g.occupiedBases(); snapshot[0] = false; snapshot.push(true);
    equal(g.occupiedBases(), [true,false,true]); equal(g.s.bases.length,3);
    contact(g); const liveSnapshot = g.occupiedBases(); liveSnapshot[0] = false;
    equal(g.occupiedBases(), [true,false,true]);
  });
  test('lock/pitch and live edits rejected; after swing, after finish allowed', () => {
    const g = game({bases:FULL});
    g.action(); equal(g.s.phase,'pitch'); equal(g.occupiedBases(),FULL); noEdit(g);
    const t = g.s.pitchDuration*.88; while(g.s.pitchT+DT<t)g.step(DT); g.step(t-g.s.pitchT); g.action();
    equal(g.s.phase,'live'); noEdit(g); g.step(DT); noEdit(g);
    finish(g); equal(g.canEditBases(),true); place(g, EMPTY); equal(g.occupiedBases(),EMPTY);
  });
  test('occupancy/one runner advances, unforced third stays, destination becomes occupied', () => {
    const g = game({bases:[true,false,true],loft:1});
    contact(g);
    // On a liner, the initial base runners hold until the ball lands.
    equal(g.occupiedBases(),[true,false,true]);
    let leftFirst = false, arrivedSecond = false;
    finish(g, s => {
      if(s.phase !== 'live')return;
      const r = s.p.runners.find(r=>r.origin===1), occ=g.occupiedBases();
      if(!r.out && r.s>1.01 && r.s<1.99 && s.p.runners[0].s<.99){leftFirst=true; equal(occ,[false,false,true],'runner between bases before batter arrives');}
      if(s.p.runners[0].s===1 && !s.p.runners[0].out)equal(occ[0],true,'batter replaces first-base runner');
      if(!r.out && r.s===2){arrivedSecond=true; equal(occ[1],true,'runner at destination');}
      equal(occ[2],true,'unforced third remains occupied');
    });
    ok(leftFirst && arrivedSecond,'departure and arrival were both observed');
    score(g,0,0,1,FULL,'1B');
  });
  test('occupancy/manual advance then hold: second to third, not home', () => {
    const g=game({bases:[false,true,false]}); contact(g);
    g.advance(); equal(g.s.p.runners.find(r=>r.origin===2).goal,3);
    g.step(DT); g.hold(); equal(g.s.p.runners.find(r=>r.origin===2).goal,3);
    equal(g.occupiedBases(),EMPTY,'both runners are between bases');
    let arrived=false;
    finish(g,s=>{if(s.phase==='live'&&s.p.runners.find(r=>r.origin===2).s===3){arrived=true;equal(g.occupiedBases(),[false,false,true]);}});
    ok(arrived,'actual third-base arrival'); score(g,0,1,0,[false,false,true],'OUT');
  });
  test('occupancy/auto advance: unforced third runner leaves and scores once', () => {
    const g=game({bases:[false,false,true],loft:1,auto:true}); contact(g);
    let departed=false,crossed=false;
    finish(g,s=>{if(s.phase!=='live')return;const r=s.p.runners.find(r=>r.origin===3);
      if(r.s>3.01&&r.s<3.99){departed=true;equal(g.occupiedBases()[2],false);}
      if(r.scored){crossed=true;equal(s.runs,1);equal(g.occupiedBases()[2],false);}
    });
    ok(departed&&crossed,'auto departure and scoring observed');score(g,1,0,1,[true,false,false],'1B');
  });
  test('occupancy/out and scored runners excluded, even at exact base (controlled fixture)', () => {
    const g=game({bases:FULL}); contact(g);
    const r1=g.s.p.runners.find(r=>r.origin===1),r2=g.s.p.runners.find(r=>r.origin===2);
    r1.out=true; r2.scored=true; // isolate occupancy from AI/score handling; no step called
    equal(g.occupiedBases(),[false,false,true]);
  });
  test('inning/third strike clears bases; next-inning setup survives and spawns', () => {
    const g=game({bases:FULL,outs:2,runs:5});
    for(let strike=1;strike<=3;strike++){
      g.action(); equal(g.s.phase,'pitch'); g.action(); // immediate swing = miss
      equal(g.s.phase,'result'); equal(g.s.strikes,strike%3);
      equal(g.occupiedBases(),strike<3?FULL:EMPTY);
    }
    score(g,5,3,0,EMPTY,'OUT'); equal(g.s.inning,1);
    equal(g.canEditBases(),true); place(g,[false,true,true]);
    contact(g); equal([g.s.inning,g.s.outs,g.s.strikes,g.s.runs],[2,0,0,5]);
    equal(g.occupiedBases(),[false,true,true]); equal(g.s.p.runners.map(r=>r.origin),[0,2,3]);
  });
  test('loaded/0 outs: home force, no run, FC, bases remain loaded', () => {
    const g=game({bases:FULL,runs:5}); contact(g);
    let homeForce=false;
    finish(g,s=>{if(s.msg.includes('本塁 フォースアウト'))homeForce=true;});
    ok(homeForce,'actual home force observed');
    equal(g.s.p.runners.find(r=>r.origin===3).out,true); score(g,5,1,0,FULL,'FC');
  });
  test('loaded/2 outs: home force is third out, zero runs, bases clear, next setup persists', () => {
    const g=game({bases:FULL,outs:2,runs:5}); contact(g); finish(g);
    ok(g.s.msg.includes('本塁 フォースアウト'),'actual home force observed');
    equal(g.s.p.runners.find(r=>r.origin===3).out,true); score(g,5,3,0,EMPTY,'FC');
    equal(g.canEditBases(),true); place(g,[true,false,true]); contact(g);
    equal([g.s.inning,g.s.outs,g.s.runs],[2,0,5]); equal(g.s.p.runners.map(r=>r.origin),[0,1,3]);
  });
  test('loaded/2 outs: run crosses first, third-base force rolls back ONLY this play', () => {
    const g=game({bases:FULL,outs:2,runs:5}); contact(g);
    // Controlled boundary fixture: speed exceeds stock 55–62. All fielding,
    // running, scoring, throw and third-out logic still execute via step().
    g.s.p.runners.find(r=>r.origin===3).speed=100;
    let crossed=false;
    finish(g,s=>{if(s.phase==='live'&&s.runs===6){crossed=true;equal(s.outs,2);}});
    ok(crossed,'must observe temporary +1 before third out');
    ok(g.s.msg.includes('3塁 フォースアウト'),'actual third-base force observed');
    equal(g.s.p.runners.find(r=>r.origin===3).scored,true);
    equal(g.s.p.runners.find(r=>r.origin===2).out,true);
    score(g,5,3,0,EMPTY,'FC');
  });
  test('loaded/0 outs: identical earlier crossing counts when force is NOT third out', () => {
    const g=game({bases:FULL,runs:5}); contact(g);
    g.s.p.runners.find(r=>r.origin===3).speed=100;
    let force=false;
    finish(g,s=>{if(s.msg.includes('3塁 フォースアウト'))force=true;});
    ok(force,'actual third-base force observed'); score(g,6,1,0,[true,true,false],'FC');
  });
  test('score/2 outs: earlier run stands on later non-force tag after batter reached first', () => {
    const g=game({bases:[false,false,true],outs:2,runs:5,loft:1}); contact(g);g.advance();
    let crossed=false;
    finish(g,s=>{if(s.phase==='live'&&s.runs===6){crossed=true;equal(s.outs,2);}});
    ok(crossed,'earlier run crossed before third out');
    ok(g.s.msg.includes('2塁 タッチアウト'),'actual non-force tag observed');
    equal(g.s.p.runners[0].reached,1); score(g,6,3,0,EMPTY,'OUT');
  });
  test('loaded/2 outs: safe liner scores exactly one, preserves two outs, bases loaded', () => {
    const g=game({bases:FULL,outs:2,runs:5,loft:1}); contact(g); finish(g);
    score(g,6,2,1,FULL,'1B');
    equal(g.s.p.runners.filter(r=>r.scored).map(r=>r.origin),[3]);
    for(let i=0;i<120;i++)g.step(DT); score(g,6,2,1,FULL,'1B'); // no duplicate scoring
  });
  test('loaded/2 outs: home run +4, one hit, bases empty, no double scoring', () => {
    const g=game({bases:FULL,outs:2,runs:5,loft:2}); contact(g); finish(g);
    score(g,9,2,1,EMPTY,'HR'); for(let i=0;i<120;i++)g.step(DT); score(g,9,2,1,EMPTY,'HR');
  });
  test('loaded/2 outs: caught liner ends inning, no run, bases empty', () => {
    const g=game({bases:FULL,outs:2,runs:5,loft:1,diff:2}); contact(g); finish(g);
    equal(g.s.p.caught,true); score(g,5,3,0,EMPTY,'OUT');
  });
  if (!makeUI) return;
  test('DOM/all eight layouts: actual checkbox clicks, model, checked and disabled', () => {
    const g=game(), ui=makeUI(g);
    for(const [,bases] of cases){
      ui.inputs.forEach((input,i)=>{if(input.checked!==bases[i])input.click();});
      equal(ui.checked(),bases);equal(g.occupiedBases(),bases);equal(ui.disabled(),EMPTY);
    }
  });
  test('DOM/pitch + live locks; disabled click and synthetic change cannot edit model', () => {
    const g=game({bases:FULL}),ui=makeUI(g);ui.main.click();ui.frame();
    equal(ui.disabled(),FULL);equal(ui.checked(),FULL);
    function attempt(){
      const before=JSON.stringify([g.s.bases,g.s.p?.runners]);
      ui.inputs.forEach((input,i)=>{
        const expected=g.occupiedBases()[i]; input.click(); equal(input.checked,expected,'disabled click');
        input.checked=!expected; input.dispatchEvent(new Event('change',{bubbles:true}));
        equal(input.checked,expected,'synthetic change restored');
      });
      equal(JSON.stringify([g.s.bases,g.s.p?.runners]),before);
    }
    attempt();const t=g.s.pitchDuration*.88;while(g.s.pitchT+DT<t)g.step(DT);g.step(t-g.s.pitchT);
    ui.main.click();ui.frame();equal(g.s.phase,'live');equal(ui.disabled(),FULL);attempt();
    finish(g);ui.frame();equal(ui.disabled(),EMPTY);equal(ui.checked(),g.occupiedBases());
  });
  test('DOM/occupancy refresh when only runner position changes', () => {
    const g=game({bases:[true,false,true],loft:1}),ui=makeUI(g);contact(g);ui.frame();
    let departed=false,arrived=false;
    finish(g,s=>{ui.frame();equal(ui.checked(),g.occupiedBases());
      if(s.phase==='live'){
        const r=s.p.runners.find(r=>r.origin===1);
        if(r.s>1.01&&r.s<1.99&&s.p.runners[0].s<.99){departed=true;equal(ui.checked(),[false,false,true]);}
        if(s.p.runners[0].s===1&&!s.p.runners[0].out)equal(ui.checked()[0],true,'batter replaces first-base runner');
        if(r.s===2){arrived=true;equal(ui.checked()[1],true);}
      }
    });
    ok(departed&&arrived,'observed DOM departure + arrival');equal(ui.checked(),FULL);equal(ui.disabled(),EMPTY);
  });
  test('DOM/third out clears checkboxes; next inning remains configurable', () => {
    const g=game({bases:FULL,outs:2}),ui=makeUI(g);contact(g);finish(g);ui.frame();
    equal(ui.checked(),EMPTY);equal(ui.disabled(),EMPTY);equal(ui.doc.getElementById('pbOut').textContent,'3');
    ui.inputs[1].click();ui.inputs[2].click();equal(ui.checked(),[false,true,true]);
    ui.main.click();ui.frame();equal(g.s.inning,2);equal(ui.checked(),[false,true,true]);equal(ui.disabled(),FULL);
    equal(ui.doc.getElementById('pbOut').textContent,'0');
  });
}

// Real browser DOM, real canvas and event dispatch; RAF is controlled to avoid races.
// A constant timestamp refreshes the UI without consuming extra simulation ticks.
function browserUI(g) {
  const doc=document.implementation.createHTMLDocument('Pixel Baseball fixture');
  doc.body.append(document.getElementById('pbGame').cloneNode(true));
  let next;
  mountGame(g,doc,callback=>{next=callback;});
  const inputs=[1,2,3].map(i=>doc.getElementById('pbBase'+i));
  return {doc,inputs,main:doc.getElementById('pbMain'),frame:()=>next(0),
    checked:()=>inputs.map(el=>el.checked),disabled:()=>inputs.map(el=>el.disabled)};
}

const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const args = process.argv.slice(2), htmlMode=args[0]==='--html';
if(htmlMode)args.shift();
const sourcePath=args[0]||path.join(__dirname,'..','pixel_baseball.html');
const html=fs.readFileSync(sourcePath,'utf8');
const scriptRe=/<script>\s*([\s\S]*?)<\/script>/g;
const scripts=[...html.matchAll(scriptRe)];
if(scripts.length!==1)throw Error('Expected one inline script in v2.1 HTML');
const boot=/mountGame\(makeGame\(\),document,requestAnimationFrame\.bind\(window\)\);\s*$/;
if(!boot.test(scripts[0][1]))throw Error('Expected original mountGame bootstrap');
const core=scripts[0][1].replace(boot,'');
if(htmlMode){
  const dest=args[1]||'pixel_baseball.regression.html';
  const runner=`\n;(()=>{\n${registerTests.toString()}\n${browserUI.toString()}\nconst results=[];\nregisterTests((name,fn)=>{try{fn();results.push({name,ok:true});}catch(e){results.push({name,ok:false,error:String(e.stack||e)});}},makeGame,browserUI);\nconst fail=results.filter(r=>!r.ok).length;\nwindow.regressionResults={total:results.length,pass:results.length-fail,fail,results};\ndocument.getElementById('pbGame').hidden=true;\nconst out=document.createElement('main');out.style.cssText='max-width:1000px;margin:auto;line-height:1.6';\nconst h=document.createElement('h1');h.textContent='Pixel Baseball v2.1 regression: '+(results.length-fail)+' / '+results.length+' PASS';out.append(h);\nconst pre=document.createElement('pre');pre.style.whiteSpace='pre-wrap';pre.textContent=results.map(r=>(r.ok?'PASS ':'FAIL ')+r.name+(r.ok?'':'\\n'+r.error)).join('\\n');out.append(pre);document.body.append(out);\ndocument.title=fail?'FAIL — Pixel Baseball regression':'PASS — Pixel Baseball regression';\n})();\n`;
  const output=html.replace(scripts[0][0],()=>'<script>\n'+core+runner+'<\/script>');
  fs.writeFileSync(dest,output); console.log(`Wrote ${dest}`);
}else{
  const context=vm.createContext({});vm.runInContext(core,context,{filename:sourcePath});
  registerTests(require('node:test'),context.makeGame,null);
}
