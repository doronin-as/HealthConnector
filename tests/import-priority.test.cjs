const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

test('only authenticated imports get temporary priority and a busy lock is respected', () => {
  const props = {API_TOKEN:'test'};
  const c = vm.createContext({});
  vm.runInContext(fs.readFileSync('apps-script/Code.gs','utf8'), c);
  c.PropertiesService = {getScriptProperties:()=>({
    getProperty:k=>props[k], setProperty:(k,v)=>{props[k]=v;}
  })};
  c.LockService = {getScriptLock:()=>({tryLock:()=>false,releaseLock(){},hasLock:()=>false})};
  c.json_ = x=>x;
  c.constantTimeTokenEquals_ = (a,b)=>a===b;
  c.activeHolderTextV1_ = ()=>'archive';
  const post = (action,token)=>c.doPost({postData:{contents:JSON.stringify({action,token})}});
  assert.equal(post('fatsecretCsv','wrong').ok,false);
  assert.equal(props.PHONE_PRIORITY_UNTIL,undefined);
  for (const action of ['fatsecretCsv','bodyCompositionV1']) {
    delete props.PHONE_PRIORITY_UNTIL;
    assert.equal(post(action,'test').errorCode,'LOCK_BUSY');
    assert.ok(Number(props.PHONE_PRIORITY_UNTIL)>Date.now());
    props.PHONE_PRIORITY_UNTIL='0';
    assert.equal(c.serverJobsPausedV1_(),false);
  }
});
