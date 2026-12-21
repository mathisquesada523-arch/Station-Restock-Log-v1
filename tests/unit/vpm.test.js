import {expect,test} from 'vitest';
import {navGroups} from '../../src/lib/nav.js';
import {friday,fleetTime,pending,service,matches} from '../../src/lib/vpm.js';
test('VPM navigation requires supervisor or admin',()=>{
  for(const role of ['supervisor','admin','director','fto','emt'])
    expect(navGroups(()=>true,true,role).staff.some(n=>n.to==='/vpm')).toBe(['supervisor','admin'].includes(role));
});
test('warning includes boundary, miles override and local day',()=>{
  const v={active:true,label:'SO-42',info:{barcode:'008',basis:'miles',target:5000,warning:500},latest:{miles:4500,hours:10}};
  expect(matches(v,'42')&&matches(v,'008')).toBe(true);
  expect(service(v)[0]).toBe('soon');
  v.latest.miles=5000;
  expect(service(v)[0]).toBe('due');
  expect(pending(v)).toBe(true);
  expect(pending({...v,away:true})).toBe(false);
  expect(friday(fleetTime(new Date('2025-01-04T04:59Z')).slice(0,10))).toBe(true);
});
