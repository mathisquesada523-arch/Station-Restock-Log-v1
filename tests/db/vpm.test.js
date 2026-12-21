import { beforeAll, expect, test } from 'vitest';
import { call, freshDb, makeUser } from './harness.js';

let db,admin,sup,fto,director,emt;
const save=(who,...entries)=>call(db,who,'vpm_save',[JSON.stringify(entries)]);
const profile={label:'QA VEHICLE',basis:'hours',interval:450,warning:50,target:900};
const check={source:'Physical',time:'2025-01-03T14:00',hours:910,miles:23000};
const board=async(day='2025-01-03',id=null)=>{
  const result=await call(db,sup,'vpm_board',[day,id]);
  expect(result.ok,result.error).toBe(true);
  return result.value;
};
const row=async()=> (await board()).vehicles.find(v=>v.label===profile.label);
async function apply(kind,data,who=sup) {
  const {id,rev}=await row();
  const r=await save(who,{id,rev,kind,data});
  expect(r.ok,r.error).toBe(true);
  return row();
}
beforeAll(async()=>{
  db=await freshDb();
  [admin,sup,fto,director,emt]=await Promise.all(['admin','supervisor','fto','director','emt'].map((role,n)=>
    makeUser(db,{role,badge:String(71000+n),email:'qa'+n+'@example.com'})));
  const r=await save(admin,{rev:0,kind:'Profile',data:profile});
  expect(r.ok,r.error).toBe(true);
},120000);

test('VPM access is independent of general staff permissions',async()=>{
  for(const who of [fto,director,emt,{role:'anon'}]){
    expect((await call(db,who,'vpm_board')).ok).toBe(false);
    expect((await save(who,{rev:0,kind:'Profile',data:profile})).ok).toBe(false);
  }
  expect((await save(sup,{...await row(),kind:'Profile',data:profile})).ok).toBe(false);
});
test('atomic validation, correction and Friday coverage',async()=>{
  const v=await row();
  const item={id:v.id,rev:v.rev,kind:'Reading',data:check};
  expect((await save(sup,item,{...item,rev:v.rev+1,data:{...check,hours:null}})).ok).toBe(false);
  expect((await row()).rev).toBe(v.rev);
  expect((await apply('Reading',check)).daily.hours).toBe(910);
  expect((await save(sup,item)).ok).toBe(false);
  expect((await save(sup,{...item,rev:v.rev+1,data:{...check,hours:800}})).ok).toBe(false);
  await apply('Reading',{...check,hours:909,note:'Correction'});
  const result=await apply('Reading',{...check,time:'2025-01-02T23:59',hours:899,confirm:true});
  expect(result.latest.hours).toBe(909);
  expect(result.daily.hours).toBe(909);
  expect((await board('2025-01-02')).vehicles.find(r=>r.id===v.id).daily.hours).toBe(899);
});
test('two vehicles save together and a jump requires confirmation',async()=>{
  const v=await row();
  const second=(await board()).vehicles.find(a=>a.id!==v.id && a.active);
  const item={id:v.id,rev:v.rev,kind:'Reading',data:{...check,miles:29000}};
  expect((await save(sup,item)).ok).toBe(false);
  const result=await save(sup,{...item,data:check},{...item,id:second.id,rev:second.rev});
  expect(result.ok,result.error).toBe(true);
  expect((await board()).vehicles.find(a=>a.id===second.id).daily.miles).toBe(29000);
});
test('movement and pickup reset only for performed LOF',async()=>{
  expect((await apply('Transfer',{region:'West'})).info.transfer.region).toBe('West');
  expect((await apply('Transfer',{})).info.transfer).toBeUndefined();
  for(const lof of ['No','Yes']){
    await apply('Ticket',{ticket:'Not Started'});
    const away=await apply('Ticket',{ticket:'In Progress'});
    expect(away.info.status).toBe('Away for repairs');
    const time=(await db.query("select to_char(now() at time zone 'America/New_York','YYYY-MM-DD HH24:MI') t")).rows[0].t;
    const v=await apply('Pickup',{...check,time,source:'Fleet',hours:925,lof,status:'In service',note:'Fleet pickup'});
    expect(v.info.target).toBe(lof==='Yes'?1375:900);
  }
});
test('mileage overrides, no hour meter and return checks',async()=>{
  const p={...profile,basis:'miles',interval:4500,warning:500,meter:false,target:24000};
  await apply('Profile',p,admin);
  const time=(await db.query("select to_char(now() at time zone 'America/New_York','YYYY-MM-DD HH24:MI') t")).rows[0].t;
  await apply('Ticket',{ticket:'Not Started'});
  await apply('Ticket',{ticket:'In Progress'});
  const v=await apply('Pickup',{time,source:'Fleet',miles:23100,lof:'Yes',status:'Reserve',note:'Oil changed'});
  expect(v.info.target).toBe(27600);
  const away=await apply('Availability',{status:'Away for repairs'});
  expect((await save(sup,{id:v.id,rev:away.rev,kind:'Availability',data:{status:'In service'}})).ok).toBe(false);
  expect((await apply('Availability',{status:'OOS at station',source:'Physical',miles:23110,time})).info.status).toBe('OOS at station');
});
test('late entries cannot exceed the next check and away readings are blocked',async()=>{
  const v=await row();
  const late=await save(sup,{id:v.id,rev:v.rev,kind:'Reading',data:{...check,time:'2025-01-03T13:00',hours:999,confirm:true}});
  expect(late.error).toMatch(/next recorded/);
  const away=await apply('Availability',{status:'Away for repairs'});
  const time=(await db.query("select to_char(now() at time zone 'America/New_York','YYYY-MM-DD HH24:MI') t")).rows[0].t;
  expect((await save(sup,{id:v.id,rev:away.rev,kind:'Reading',data:{...check,time}})).error).toMatch(/away/);
  await apply('Availability',{status:'Reserve',source:'Physical',time,miles:23115});
});
test('station mapping, barcode collision and disabled tracking',async()=>{
  expect((await apply('Transfer',{station:'42',region:'West'})).info.transfer.region).toBe('Bayshore');
  await apply('Transfer',{});
  const v=await apply('Profile',{...profile,basis:'off',barcode:'qa123'},admin);
  expect((await save(admin,{kind:'Profile',rev:0,data:{...profile,label:'QA OTHER',barcode:' QA123 '}})).error).toMatch(/barcode/);
  expect((await save(sup,{kind:'Ticket',id:v.id,rev:v.rev,data:{ticket:'Not Started'}})).error).toMatch(/tracking/);
});
test('roster coverage respects creation, retirement and reactivation',async()=>{
  const v=await row();
  expect(v.onRoster).toBe(false);
  await db.query("update eom_vehicles set created_at='2024-01-01' where id=$1",[v.id]);
  await apply('Profile',{...profile,active:false},admin);
  expect((await row()).onRoster).toBe(true);
  await db.query("update vpm_roster_changes set changed='2025-01-02' where vehicle=$1",[v.id]);
  await apply('Profile',{...profile,active:true},admin);
  expect((await row()).onRoster).toBe(false);
});
test('damage stays with retired roster entry and photo is private',async()=>{
  const photo='data:image/jpeg;base64,/9j/AA==';
  const v=await apply('Damage',{description:'Dent',location:'Front',photo});
  const e=(await board(null,v.id)).history[0];
  expect(e.photo).toBe(true);
  expect((await call(db,fto,'vpm_photo',[e.id])).value).toBeNull();
  expect((await call(db,sup,'vpm_photo',[e.id])).value).toBe(photo);
  await apply('Damage update',{damage:e.id,stage:'Repaired'});
  expect((await apply('Profile',{...profile,active:false},admin)).active).toBe(false);
  expect((await board(null,v.id)).history.some(a=>a.id===e.id)).toBe(true);
});
