const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

for (const model of ['MJTZC01YM','XMTZC05HM']) {
  test(model + ' preserves model, impedance precision and existing column positions', () => {
    const c = vm.createContext({});
    vm.runInContext(fs.readFileSync('apps-script/Code.gs','utf8'), c);
    const writes = [];
    c.assertMeasurementsWritableV1_ = () => {};
    c.ensureSheet_ = (_, name, headers) => ({name,headers});
    c.upsertByKey_ = (sheet, rows) => writes.push({sheet,row:rows[0]});
    c.upsertDayObjectsPartialV3_ = () => {};
    const measurement = {id:'sample',date:'2026-12-10',weightKg:106.2,model,
      impedanceOhm:456.7,impedance250Ohm:398.2};
    c.importBodyCompositionV1_({getSpreadsheetTimeZone:()=> 'UTC'}, {appendRow(){}}, {measurement});
    const {sheet,row} = writes[0];
    assert.equal(row.length,sheet.headers.length);
    assert.equal(row[4],model);
    assert.equal(row[6],456.7);
    assert.equal(sheet.headers[19],'SyncedAt');
    assert.equal(sheet.headers[20],'Impedance250Ohm');
    assert.equal(row[20],model === 'MJTZC01YM' ? 398.2 : null);
    assert.equal(writes[1].row[7],'xiaomi.scale.' + model.toLowerCase());
  });
}
