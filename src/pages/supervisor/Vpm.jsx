import { ChevronRight, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../auth/context.js';
import { useAsync } from '../../lib/hooks.js';
import { rpc } from '../../lib/supabase.js';
import { Modal, PageHeader } from '../../components/ui.jsx';
import { compareValues } from '../../lib/sort.js';
import { current, reading, status, service, pending, matches, fleetTime, friday, extinguisherDue, vehicleNumber, lower, FLEET_TABS, fleetTab } from '../../lib/vpm.js';
import './vpm.css';

const regions = ['West','South','Central','Bayshore'];
const statuses = ['In service','OOS at station','Away for repairs','Reserve'];
const unique = values => [...new Set(values.filter(Boolean))].sort();
const place = i => [i.region,i.station && 'Station '+i.station,i.unit].filter(Boolean).join(' · ') || 'Unassigned';
const when = t => fleetTime(new Date(t)).replace('T',' ');
const entry = (v,kind,data) => { const rest={...data}; delete rest.sure; return {id:v.id,rev:v.rev,kind,data:rest}; };
const usable = v => v.active && !v.away && status(v)!=='Away for repairs';
const actionName = (k,i) => ({Reading:'Enter readings',Profile:'Edit vehicle',Ticket:i.ticket==='Not Started'?'Drop off at Fleet':'Log LOF ticket',Pickup:'Fleet pickup',Damage:'Report damage'})[k]||k;
const ticketOpen = v => ['Not Started','In Progress'].includes(v.info.ticket);
const fields = (data,update) => (key,label,type='text',required=false) => {
  const props = {value:data[key] ?? '',required,onChange:e=>update({...data,[key]:e.target.value})};
  return <label className="field" key={key}>{label}
    {Array.isArray(type) ? <select {...props}><option value="">Choose…</option>{type.map(t=><option key={t}>{t}</option>)}</select>
      : <input {...props} type={type} min={type==='number'?0:undefined} step={type==='number'?'any':undefined}/>}
  </label>;
};

export default function Vpm() {
  const {profile} = useAuth();
  if (!['admin','supervisor'].includes(profile?.role)) return <p>Not available for your role.</p>;
  return <Board admin={profile.role==='admin'}/>;
}

function Board({admin}) {
  const [date,setDate] = useState('');
  const [more,setMore] = useState(false);
  const [filter,setFilter] = useState('');
  const [search,setSearch] = useState('');
  const [area,setArea] = useState({});
  const [dialog,open] = useState(null);
  const [notice,setNotice] = useState('');
  const [tab,setTabState] = useState(()=>{try{return localStorage.getItem('vpm-tab')||'Ambulances';}catch{return 'Ambulances';}});
  const setTab=t=>{setTabState(t);try{localStorage.setItem('vpm-tab',t);}catch{/* private mode */}};
  const {data,error,reload,refreshing} = useAsync(()=>rpc('vpm_board',{day_of:date||null}),date);
  useEffect(()=>{
    const timer=setInterval(()=>{
      if(!date && data?.today && data.today!==fleetTime().slice(0,10)) reload();
    },30000);
    return ()=>clearInterval(timer);
  },[date,data?.today,reload]);
  if (!data) return <p>{error || 'Loading fleet…'}</p>;
  const day = date || data.today;
  const fleet = data.vehicles || [];
  const code=v=>String(v.info.barcode||'').trim().toUpperCase();
  const all=fleet.map(v=>({...v,duplicate:code(v) && fleet.some(o=>o.id!==v.id && code(o)===code(v))}));
  const conflict=all.filter(v=>v.duplicate && code(v)===search.trim().toUpperCase());
  const historical=day!==data.today;
  const searching=!!search.trim();

  // Searching looks across every tab, so an SO number is never hidden behind the wrong tab.
  const shown=v=>searching || fleetTab(v)===tab;
  const base = all.filter(v=>shown(v) && matches(v,search) && (!area.region || current(v).region===area.region)
    && (!area.station || current(v).station===area.station));
  const cards = {
    'LOF due': v=>service(v)[0]==='due',
    'Due soon': v=>service(v)[0]==='soon',
    'Open LOF': ticketOpen,
    'In service': v=>status(v)==='In service',
    'Reserve': v=>status(v)==='Reserve',
    'OOS': v=>statuses.slice(1,3).includes(status(v)) || status(v)==='OOS • verify location',
    'Check when back': v=>v.away,
    'Extinguisher': v=>extinguisherDue(v,data.today),
    ...(admin?{'Review': v=>v.duplicate || v.info.review || !v.info.status || service(v)[0]==='unknown'}:{}),
    'Unchecked': pending,
    'Checked': v=>v.daily && !v.away,
    'Retired': v=>!v.active,
  };
  const subset = name=>base.filter(v=>(name==='Retired'?!v.active:historical?v.onRoster:v.active) && (!name || cards[name](v)));
  const list = subset(filter);
  // Bulk picker in number order (SO-23 before SO-50).
  const eligible=all.filter(usable).sort((x,y)=>compareValues(x.label,y.label));
  const present=unique(list.map(v=>current(v).region||'Unassigned'));
  const groups=[...regions.filter(r=>present.includes(r)),...present.filter(r=>!regions.includes(r))];
  const done=subset('Checked').length;
  const remaining=subset('Unchecked').length;
  const selected=[area.region,area.station && 'Station '+area.station,filter,date].filter(Boolean);
  const quick=['LOF due','Due soon','Open LOF','OOS'];
  const toggle=name=>setFilter(filter===name?'':name);
  const f = fields(area,setArea);
  function launch(kind,v){setNotice('');open({kind,v});}
  return <div className="vpm stack">
    <PageHeader title="Vehicle maintenance">
      <button className="btn" title="Refresh" aria-label="Refresh" disabled={refreshing} onClick={reload}><RefreshCw size={17}/></button>
      {admin && <button className="btn" onClick={()=>launch('Profile',{rev:0,info:{},active:true})}>Add vehicle</button>}
      <button className="btn btn-primary" disabled={!eligible.length} onClick={()=>launch('Bulk',eligible)}>Bulk readings</button>
    </PageHeader>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <div className="vp-toolbar">
      <label className="field"><input type="search" aria-label="Find vehicle" placeholder="SO number or Fleet barcode" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <button className="btn" aria-expanded={more} onClick={()=>setMore(!more)}><SlidersHorizontal size={16}/>Filters</button>
    </div>
    <div className="segmented vp-tabs" role="tablist" aria-label="Vehicle type">
      {FLEET_TABS.map(t=>{const n=all.filter(v=>fleetTab(v)===t && (historical?v.onRoster:v.active)).length;
        return (t!=='Other' || n>0 || tab==='Other') && <button key={t} type="button" role="tab" aria-selected={!searching && tab===t}
          className={!searching && tab===t?'seg on':'seg'} onClick={()=>{setTab(t);setSearch('');}}>{t} <span>{n}</span></button>;})}
    </div>
    {searching && <small>Searching all vehicles.</small>}
    {historical && <small>Checks reflect the selected day. Vehicle details and assignments show current information.</small>}
    {conflict.length>1 && <p className="soon" role="alert">Shared barcode · {conflict.map(v=>v.label).join(', ')}. Verify the vehicle number before entering readings.</p>}
    {more && <div className="vp-filters">
      {f('region','Region',unique(all.map(v=>current(v).region)))}
      {f('station','Station',unique(all.map(v=>current(v).station)))}
      <label className="field">Show<select value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="">All vehicles</option>
        {Object.keys(cards).map(name=><option key={name} value={name}>{name} ({subset(name).length})</option>)}
      </select></label>
      <label className="field">Checklist date<input type="date" value={day} max={data.today} onChange={e=>setDate(e.target.value===data.today?'':e.target.value)}/></label>
    </div>}
    {(selected.length>0 || search) && <div className="vp-line"><span>{selected.join(' · ')}</span>
      <button className="link-btn" onClick={()=>{setArea({});setSearch('');setFilter('');setDate('');}}>Clear all</button></div>}
    <div className="vp-summary">{quick.map(name=><button key={name} aria-pressed={filter===name}
      onClick={()=>toggle(name)}><strong className={name==='LOF due' && subset(name).length?'due':''}>{subset(name).length}</strong>{name==='Open LOF'?'LOF tickets':name}</button>)}</div>
    <button className="vp-progress" aria-pressed={filter==='Unchecked'} onClick={()=>toggle('Unchecked')}>
      <span className="vp-line"><strong>{friday(day)?'Friday fleet check':'Daily checks'} · {done}/{done+remaining}</strong>
      <span>{remaining} left <ChevronRight size={16}/></span></span>
      <progress aria-label="Checks completed" value={done} max={done+remaining||1}/>
    </button>
    <strong>Fleet · {list.length} {list.length===1?'vehicle':'vehicles'}</strong>
    {!list.length && <p>No vehicles match.</p>}
    {groups.map(group=>{
      const rows=list.filter(v=>(current(v).region||'Unassigned')===group);
      return <details className="vp-group" name={searching?undefined:'vpm-region'} key={[group,filter,search,area.region,area.station].join()} open={searching || groups.length===1 || list.length<=8 && groups[0]===group}>
        <summary><ChevronRight size={17}/>{group}<span>{rows.length}</span></summary>
        {rows.map(v=>{
          const [tone,text]=service(v);
          const r=reading(v);
          return <div key={v.id} className="vp-row">
            <button onClick={()=>launch('Details',v)}>
              <span><strong>{v.label}</strong> · {status(v)}<small>{place(current(v))}</small>
                {v.duplicate && <small className="soon">Shared barcode · verify number</small>}
                {v.info.transfer && <small>Home · {place(v.info)}</small>}</span>
              <span><b className={tone}>{tone==='due'?'LOF due · ':tone==='soon'?'Due soon · ':tone==='ok'?'Not due · ':''}{text}</b><small>{r.miles ?? '—'} mi · {r.hours ?? '—'} h</small>
                <small>{ticketOpen(v)?v.info.ticket:''} {extinguisherDue(v,data.today)?'Check extinguisher':''}</small></span>
              <span>{v.away?'Check when back':v.daily?'✓ Checked':'Unchecked'}
                {date && v.daily && <small>{v.daily.miles} mi · {v.daily.hours??'—'} h · {v.daily.author}</small>}
                <small>{r.checked?when(r.checked).slice(5,10).split('-').reverse().join('/')+' '+r.author.split(/\s+/).map(s=>s[0]).join(''):r.date?'Scan '+r.date:'No check yet'}</small></span>
            </button>
            {v.active && !v.away && status(v)!=='Away for repairs' && <button className="btn" onClick={()=>launch('Reading',v)}>Update</button>}
          </div>;
        })}
      </details>;
    })}
    {dialog && <Editor {...dialog} stations={data.stations||{}} key={dialog.kind} admin={admin} day={day} launch={launch} close={()=>open(null)}
      saved={()=>{open(null);setNotice('Saved · '+dialog.kind);reload();window.dispatchEvent(new Event('vpm-saved'));}}/>}
  </div>;
}

function Details({v,admin,launch}) {
  const {data,error}=useAsync(()=>rpc('vpm_board',{focus:v.id}),v.id);
  const events=data?.history||[];
  const i=v.info;
  const r=reading(v);
  const pickup=i.ticket==='In Progress';
  const actions=v.active?['Transfer','Damage']:[];
  if(v.active){
    if(!v.away && status(v)!=='Away for repairs') actions.unshift('Reading');
    actions.push(pickup?'Pickup':'Availability');
    if(!pickup && ['hours','miles'].includes(i.basis)) actions.push('Ticket');
  }
  if(admin) actions.push('Profile');
  const [photo,setPhoto]=useState('');
  const seen=new Set();
  return <>
    <strong>{status(v)} · {place(current(v))}</strong>
    {i.transfer && <p>Permanent · {place(i)}</p>}
    <p>{r.miles??'—'} miles · {r.hours??'—'} hours · {r.checked?when(r.checked)+' '+r.author:'Scan '+(r.date||'—')}</p>
    {i.scan && v.latest && <small>Scan baseline · {i.scan.miles??'—'} mi · {i.scan.hours??'—'} h · {i.scan.date||'Undated'} (year unknown)</small>}
    {v.duplicate && <p className="soon">Shared barcode · confirm {v.label} before recording readings.</p>}
    <p>LOF · {service(v)[1]} {i.target!=null && i.basis!=='off' && ' · Target '+i.target+' '+i.basis} · {i.ticket||'No ticket'}</p>
    {admin && i.review && <p className="soon">Review · {i.review}</p>}
    <div className="vp-grid">{actions.map(k=><button type="button" className="btn" key={k} onClick={()=>launch(k,v)}>
      {actionName(k,i)}</button>)}</div>
    <details name="vp-history"><summary>Vehicle profile</summary>
      {['barcode','type','height','manufacturer','extinguisher','expires','basis','interval','warning'].map(key=><p key={key}>{key} · {i[key]??'—'}</p>)}
    </details>
    {error && <p role="alert">{error}</p>}
    <details name="vp-history"><summary>Damage history · {events.filter(e=>e.kind==='Damage').length}</summary>
    {data && !events.some(e=>e.kind==='Damage') && <p>No damage reported.</p>}
    {events.filter(e=>e.kind==='Damage').map(e=><div key={e.id}>
      <b>{e.details.location} · {events.find(a=>a.details.damage===e.id && a.kind==='Damage update')?.details.stage||'New'}</b>
      <p>{e.details.description} · {e.author} · {when(e.entered)}</p>
      {e.photo && <button type="button" className="btn" onClick={()=>rpc('vpm_photo',{event_id:e.id}).then(setPhoto).catch(()=>setPhoto('error'))}>View photo</button>}
      {v.active && <button type="button" className="btn" onClick={()=>launch('Damage update',{...v,damage:e.id})}>Update damage</button>}
    </div>)}
    {photo && (photo==='error'?<p>Photo unavailable</p>:<img alt="Vehicle damage" src={photo} style={{maxWidth:'100%'}}/>)}
    </details>
    <details name="vp-history"><summary>Daily readings</summary>
      {events.filter(e=>e.checked).sort((a,b)=>b.checked.localeCompare(a.checked)).map(e=>{
        const date=when(e.checked).slice(0,10);
        if(seen.has(date)) return null;
        seen.add(date);
        return <p key={date}>{date} · {e.details.miles} mi · {e.details.hours??'—'} h · {e.author}</p>;
      })}
    </details>
    <details name="vp-history"><summary>All changes · {events.length}</summary>
      {events.map(e=><details key={e.id}><summary>{e.kind} · {when(e.entered)} · {e.author}</summary>
        {Object.entries(e.details).map(([k,val])=><p key={k}>{k} · {String(val)}</p>)}</details>)}
    </details>
  </>;
}

function Readings({v,data,update}) {
  const f=fields(data,update);
  const r=reading(v);
  const low=lower(r,data);
  return <>
    <p>{v.label}{v.duplicate?' · Shared barcode':''} · Previous {r.miles??'—'} mi · {r.hours??'—'} h</p>
    <div className="vp-grid">{f('miles','Mileage','number',true)}
      {v.info.meter!==false && f('hours','Engine hours','number',true)}</div>
    {f('note',data.source==='Fleet'?'Work done':low?'Reason for lower reading':'Note','text',data.source==='Fleet'||low)}
    {low && data.source!=='Fleet' && <small className="soon">Lower than the previous reading. Give a reason.</small>}
    {(Number(data.miles)>Number(r.miles)+1000 || Number(data.hours)>Number(r.hours)+100 || data.time<(r.checked?when(r.checked).replace(' ','T'):fleetTime().slice(0,10))) &&
      <label className="check"><input type="checkbox" required checked={!!data.confirm} onChange={e=>update({...data,confirm:e.target.checked})}/>Confirm unusual or backdated readings</label>}
    {v.duplicate && <label className="check soon"><input type="checkbox" required checked={!!data.sure} onChange={e=>update({...data,sure:e.target.checked})}/>Shared barcode · yes, this is {v.label}</label>}
  </>;
}

async function jpeg(file) {
  const image=await createImageBitmap(file);
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,1100/Math.max(image.width,image.height));
  canvas.width=image.width*scale;
  canvas.height=image.height*scale;
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
  image.close();
  return canvas.toDataURL('image/jpeg',0.7);
}

function Editor({kind,v,day,admin,launch,close,saved,stations}) {
  const i=v.info||{};
  const bulk=kind==='Bulk';
  const pickup=kind==='Pickup';
  const availability=kind==='Availability';
  const [data,set]=useState(()=>{
    if(kind==='Profile') {
      const {type,barcode,manufacturer,height,extinguisher,expires,region,station,unit,basis,interval,warning,meter,target,review,custom}=i;
      return {label:v.label,type,barcode,manufacturer,height,extinguisher,expires,region,station,unit,basis:basis||'hours',
        interval:interval??450,warning:warning??50,meter:meter!==false,target,review,custom,active:v.active};
    }
    if(kind==='Transfer') return {region:'',...i.transfer};
    if(kind==='Ticket') return {ticket:i.ticket==='Not Started'?'In Progress':'Not Started'};
    if(kind==='Damage update') return {damage:v.damage};
    if(bulk||kind==='Reading'||pickup||availability) return {
      source:pickup?'Fleet':availability?'Physical':'ImageTrend',
      time:(pickup||availability?fleetTime().slice(0,10):day)+fleetTime().slice(10)};
    return {};
  });
  const dirty=useRef(false);
  const [discard,askDiscard]=useState(false);
  const dismiss=()=>{
    if(busy) return;
    if(dirty.current) askDiscard(true);
    else close();
  };
  useEffect(()=>{
    const warn=e=>{if(dirty.current){e.preventDefault();e.returnValue=true;}};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[]);
  const [lookup,find] = useState('');
  const [expanded,expand] = useState(null);
  const [rows,change]=useState({});
  const selected=bulk?v.filter(row=>rows[row.id]):[];
  const available=bulk?v.filter(row=>!rows[row.id] && matches(row,lookup)):[];
  const [busy,lock]=useState(false);
  const [error,fail]=useState('');
  const f=fields(data,set);
  const returning=availability && i.status==='Away for repairs' && data.status && data.status!==i.status;
  const checking=bulk||kind==='Reading'||pickup||returning;
  const assignment=<>
    <label className="field">Region<select value={data.region||''} onChange={e=>set({...data,region:e.target.value,station:''})}>
      <option value="">Unassigned</option>{regions.map(r=><option key={r}>{r}</option>)}
    </select></label>
    <label className="field">Station<select value={data.station||''} onChange={e=>set({...data,station:e.target.value,region:stations[e.target.value]||data.region})}>
      <option value="">Unassigned</option>{Object.entries(stations).map(([n,r])=><option key={n} value={n}>{n} · {r}</option>)}
    </select></label>
    {f('unit','MedStar unit')}</>;
  const toggle=(k,label)=><label className="check"><input type="checkbox" checked={data[k]} onChange={e=>set({...data,[k]:e.target.checked})}/>{label}</label>;
  async function submit(e){
    e.preventDefault();
    if(busy||discard)return;
    if(bulk){
      const invalid=e.currentTarget.querySelector('input:invalid,select:invalid');
      if(invalid){
        const id=invalid.closest('details')?.dataset.vehicle;
        if(id) expand(id);
        fail('Complete the highlighted field before saving.');
        requestAnimationFrame(()=>{invalid.focus();invalid.reportValidity();});
        return;
      }
    }
    lock(true);fail('');
    try{
      let payload={...data};
      if(kind==='Profile'){
        if(data.meter===false && data.basis==='hours') throw new Error('Choose mileage or turn tracking off for a vehicle without an hour meter.');
        if(data.target==='' || data.target==null) delete payload.target;
        payload.label=vehicleNumber(data.label);
        if(v.active && !data.active && !window.confirm('Retire this vehicle from VPM and EOM? History will remain.')) return;
      }
      if(kind==='Transfer' && !data.region) {
        if (!i.transfer) throw new Error('Choose a temporary region.');
        payload={};
      }
      if(kind==='Damage'){
        const file=e.currentTarget.elements.picture.files[0];
        if(file) payload.photo=await jpeg(file);
      }
      const entries=bulk?v.filter(row=>rows[row.id]).map(row=>entry(row,'Reading',{...data,...rows[row.id]})):[entry(v,kind,payload)];
      await rpc('vpm_save',{entries});
      saved();
    }catch(err){fail(err.message||'Could not save. Check your entries.');}
    finally{lock(false);}
  }
  const title=bulk?'Bulk readings':kind==='Profile'&&!v.id?'Add vehicle':v.label+' · '+(kind==='Details'?'Details':kind==='Reading'?'Readings':actionName(kind,i));
  return <Modal open onClose={dismiss} title={title}>
    <form className="vpm vp-editor stack" noValidate={bulk} onChange={e=>{if(e.target.type!=='search')dirty.current=true;if(error)fail('');}} onSubmit={submit} onInvalid={e=>{
      const section=e.target.closest('details');
      if(section && !bulk) section.open=true;
    }}>
      {kind==='Details' && <Details {...{v,admin,launch}}/>}
      {kind==='Profile' && <>
        <details name="vp-profile" open><summary>Vehicle</summary>
        <div className="vp-grid">{f('label','Vehicle number','text',true)}{f('barcode','Fleet barcode')}
          <label className="field">Type or specialty<input list="vp-types" value={data.type||''} onChange={e=>{
            const type=e.target.value;
            const qrv=type.toUpperCase()==='QRV';
            set({...data,type,...(!v.id && (qrv||type==='Ambulance')?{basis:qrv?'miles':'hours',interval:qrv?4500:450,warning:qrv?500:50,target:''}:{})});
          }}/><datalist id="vp-types"><option>Ambulance</option><option>QRV</option><option>Specialty</option></datalist></label>{f('manufacturer','Manufacturer')}{f('height','Height')}
          {f('custom','Custom availability')}</div>
          {toggle('active','Active in VPM and EOM')}</details>
        <details name="vp-profile"><summary>Equipment and notes</summary>
        <div className="vp-grid">{f('extinguisher','Extinguisher brand')}{f('expires','Extinguisher expiry','date')}</div>
        {f('review','Review note')}</details>
        <details name="vp-profile"><summary>Permanent assignment</summary><div className="vp-grid">{assignment}</div></details>
        <details name="vp-profile"><summary>LOF settings · {data.basis}</summary>
        <label className="field">Service basis<select value={data.basis} onChange={e=>{
          const basis=e.target.value;
          set({...data,basis,interval:basis==='miles'?4500:450,warning:basis==='miles'?500:50,target:''});
        }}><option value="hours">Engine hours</option><option value="miles">Mileage (QRV)</option><option value="off">Off</option></select></label>
        {data.basis!=='off' && <div className="vp-grid">{f('interval','Interval','number',true)}{f('warning','Warn within','number',true)}{f('target','Next due','number')}</div>}
        {toggle('meter','Has hour meter')}</details>
      </>}
      {kind==='Transfer' && <><p>Home · {place(i)}. Leave region blank to return home.</p>{assignment}</>}
      {kind==='Ticket' && <><strong>{data.ticket}</strong>
        <p>{data.ticket==='Not Started'?'Confirm you submitted the LOF ticket in D4H. Vehicle still in possession.':'Confirm Fleet drop-off. Vehicle will be marked away for repairs.'}</p>{f('note','Note')}</>}
      {(pickup||availability) && f('status','Readiness',unique([...statuses,i.custom]).filter(s=>!pickup||s!=='Away for repairs'),true)}
      {pickup && f('lof','LOF performed?',['Yes','No'],true)}
      {pickup && data.lof==='Yes' && (!i.basis || i.basis==='off') && <p className="soon">Tracking is off. No new target will be set.</p>}
      {availability && !returning && f('note','Note')}
      {checking && <>
        {f('time','Checked at · Eastern','datetime-local',true)}
        {data.time< fleetTime().slice(0,10) && <small>Late entry · confirm the actual check time.</small>}
        {!pickup && f('source','Source',['ImageTrend','Physical'],true)}
        {bulk && <>
          <label className="field">Find vehicle · {selected.length} selected
            <input type="search" placeholder="SO number or Fleet barcode" value={lookup} onChange={e=>find(e.target.value)}/>
          </label>
          <label className="field">Add vehicle
            <select value="" disabled={!available.length} onChange={e=>{
              const id=e.target.value;
              if(!id) return;
              change({...rows,[id]:{}});
              expand(id);
              find('');
            }}>
              <option value="">{available.length?'Choose a vehicle':'No other matches'}</option>
              {available.map(row=><option key={row.id} value={row.id}>{row.label} · {place(current(row))}{row.duplicate?' · Shared barcode':''}</option>)}
            </select>
          </label>
        </>}
        {bulk?selected.map(row=><details key={row.id} data-vehicle={row.id} open={expanded===row.id}>
          <summary onClick={e=>{e.preventDefault();expand(expanded===row.id?null:row.id);}}>
            {row.label} · {rows[row.id].miles || '—'} mi · {rows[row.id].hours || '—'} h
          </summary>
          <Readings v={row} data={{...data,...rows[row.id]}} update={values=>{
            const {miles,hours,note,confirm,sure}=values;
            change({...rows,[row.id]:{miles,hours,note,confirm,sure}});
          }}/>
          <button type="button" className="link-btn" onClick={()=>change({...rows,[row.id]:null})}>Remove {row.label}</button>
        </details>):<Readings v={v} data={data} update={set}/>}
      </>}
      {pickup && data.lof==='Yes' && ['hours','miles'].includes(i.basis) && data[i.basis] &&
        <strong>Next LOF · {Number(data[i.basis])+Number(i.interval)} {i.basis}</strong>}
      {kind==='Damage' && <>
        {f('location','Location',['Front','Rear','Driver side','Passenger side','Roof','Cab','Patient compartment','Other'],true)}
        {f('description','Description','text',true)}
        <label className="field">Optional photo<input type="file" name="picture" accept="image/*"/></label>
      </>}
      {kind==='Damage update' && <>{f('stage','Status',['Acknowledged','Scheduled for repair','Repaired'],true)}{f('note','Note')}</>}
      {error && !discard && <p role="alert" className="due">{error}</p>}
      {discard?<div className="vp-footer" role="alert">
        <button type="button" className="btn" onClick={()=>askDiscard(false)}>Keep editing</button>
        <button type="button" className="btn btn-danger" onClick={close}>Discard changes</button>
      </div>:<div className="vp-footer">
        <button type="button" className="btn" disabled={busy} onClick={dismiss}>Close</button>
        {kind!=='Details' && <button className="btn btn-primary" disabled={busy||bulk&&!Object.values(rows).some(Boolean)}>{busy?'Saving…':'Save'}</button>}
      </div>}
    </form>
  </Modal>;
}
