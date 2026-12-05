const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function server() {
  const c = vm.createContext({});
  vm.runInContext(fs.readFileSync('apps-script/Code.gs','utf8'), c);
  return c;
}
test('distinct workout types, repeated sync and archive-only mode', () => {
  const c = server(), formulas = new Map();
  const book = {getSheetByName: n => formulas.get(n), getSpreadsheetLocale: () => 'ru_RU'};
  c.ensureSheet_ = (_, name) => {
    const v = {getMaxRows:()=>100, getRange:()=>({setFormula:f=>v.formula=f})};
    formulas.set(name,v);
    return v;
  };
  const rows = [57,70,83,57].map(code=>['id',0,0,code]);
  for(let i=0;i<2;i++) c.workoutViews_(book,{getLastRow:()=>5},rows);
  assert.equal(formulas.size,3);
  assert.match(formulas.get('HC_Спорт_57_Беговая дорожка').formula,/D2:D=57;/);
  assert.equal(c.exerciseName_(70),'Силовая тренировка');
  assert.equal(c.exerciseName_(83),'Йога');
  assert.match(c.exerciseName_(999),/999/);
  c.workoutViews_(null,{archiveOnly:true},rows);
});
test('temporary phone priority expires and respects persistent pause',()=>{
  const c=server(), props={};
  c.PropertiesService={getScriptProperties:()=>({getProperty:k=>props[k]})};
  props.PHONE_PRIORITY_UNTIL=Date.now()+60000;
  assert.equal(c.serverJobsPausedV1_(),true);
  props.PHONE_PRIORITY_UNTIL=Date.now()-1;
  assert.equal(c.serverJobsPausedV1_(),false);
  props[vm.runInContext('SERVER_JOBS_PAUSED_PROP_V1',c)]='1';
  assert.equal(c.serverJobsPausedV1_(),true);
});
