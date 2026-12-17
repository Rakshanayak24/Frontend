(() => {
  const cfg = window.CROWD_CONFIG || {};
  const apiBase = (cfg.apiBaseUrl || '/api').replace(/\/$/, '');
  const app = document.querySelector('#app');
  const toast = document.querySelector('#toast');
  const localToday = () => { const d=new Date();d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,10); };
  const state = {
    token: sessionStorage.getItem('crowd_token') || '',
    user: sessionStorage.getItem('crowd_user') || '',
    page: 'overview', busy: false, loading: false, error: '',
    occupancy: null, footfall: null, dwell: null, occupancySeries: [], demographics: null,
    entries: [], pageNo: 1, pageSize: 10, total: null, date: localToday(),
    sites: [], siteId: cfg.siteId || '',
    socket: null, socketState: 'connecting', lastAlert: null, liveHistory: [], showPassword: false,
    filters: { search: '', status: 'all', from: '', to: '' }
  };
  const fmt = (v) => Number.isFinite(Number(v)) ? Number(v).toLocaleString() : '—';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const first = (...vals) => vals.find(v => v !== undefined && v !== null);
  const val = (obj, keys) => { for (const key of keys) { const parts=key.split('.'); let cur=obj; for(const p of parts) cur=cur?.[p]; if(cur!==undefined&&cur!==null) return cur; } return undefined; };
  const unwrap = (data) => data?.data ?? data?.result ?? data;
  let toastTimer;
  function notify(msg, type='') { toast.textContent=msg; toast.className=`toast show ${type}`; clearTimeout(toastTimer); toastTimer=setTimeout(()=>toast.className='toast',3400); }

  async function request(path, { method='POST', body, auth=true, query='' }={}) {
    const headers = { 'Content-Type':'application/json', 'Accept':'application/json' };
    if(auth && state.token) headers.Authorization = /^Bearer\s/i.test(state.token) ? state.token : `Bearer ${state.token}`;
    const res = await fetch(`${apiBase}${path}${query}`, { method, headers, body:body===undefined?undefined:JSON.stringify(body) });
    const raw = await res.text(); let data={};
    try { data=raw?JSON.parse(raw):{}; } catch { data={message:raw}; }
    if(!res.ok) throw new Error(data?.message || data?.error || `Request failed (${res.status})`);
    return data;
  }

  function renderLogin() {
    app.innerHTML = `<section class="login-shell"><div class="login-art"><div class="art-grid"></div><div class="art-top"><div class="brand light"><span class="brand-mark"><i></i><i></i><i></i><i></i></span><span>SENTINEL</span></div><span class="eyebrow">VENUE INTELLIGENCE PLATFORM</span></div><div class="art-copy"><div class="art-orb"><span></span><span></span><span></span></div><p class="eyebrow">SEE THE WHOLE PICTURE</p><h1>Every crowd has<br/>a <em>pattern.</em></h1><p>Make confident decisions with a live view of the people, places, and moments that matter.</p></div><div class="art-foot"><span><b class="pulse-dot"></b> LIVE OPERATIONS</span><span>01 — 03</span></div></div><div class="login-panel"><div class="login-mobile-brand"><div class="brand"><span class="brand-mark"><i></i><i></i><i></i><i></i></span><span>SENTINEL</span></div></div><form class="login-card" id="login-form"><div class="login-heading"><span class="eyebrow">WELCOME BACK</span><h2>Sign in to your<br/>workspace</h2><p>Enter your credentials to access your venue dashboard.</p></div>${state.error?`<div class="form-error" role="alert"><span>!</span>${esc(state.error)}</div>`:''}<label class="field-label" for="email">Email or login ID</label><div class="input-wrap"><span class="input-icon">@</span><input id="email" name="email" type="text" autocomplete="username" placeholder="you@company.com" required autofocus /></div><label class="field-label" for="password">Password</label><div class="input-wrap"><span class="input-icon lock-icon">▣</span><input id="password" name="password" type="${state.showPassword?'text':'password'}" autocomplete="current-password" placeholder="Enter your password" required /><button class="show-pass" type="button" aria-label="${state.showPassword?'Hide':'Show'} password">${state.showPassword?'Hide':'Show'}</button></div><button class="primary-button sign-in" type="submit" ${state.busy?'disabled':''}>${state.busy?'<span class="spinner"></span> Signing in…':'Sign in <span>→</span>'}</button><div class="secure-note"><span>◈</span> Your connection is encrypted and secure</div><p class="login-help">Need access? <span>Contact your workspace administrator</span></p></form><footer class="login-footer">© 2025 Sentinel Technologies <span>Privacy&nbsp;&nbsp; · &nbsp;&nbsp;Terms</span></footer></div></section>`;
    document.querySelector('#login-form')?.addEventListener('submit', login);
    document.querySelector('.show-pass')?.addEventListener('click',()=>{state.showPassword=!state.showPassword;renderLogin();document.querySelector('#password').focus();});
  }
  async function login(e) {
    e.preventDefault(); if(state.busy)return; state.busy=true;state.error='';renderLogin();
    const email=e.currentTarget.elements.email.value; const password=e.currentTarget.elements.password.value;
    try {
      const response=await request('/auth/login',{auth:false,body:{email,password}});
      const data=unwrap(response); const token=first(val(data,['accessToken','access_token','token','jwt']), val(response,['accessToken','access_token','token','jwt']));
      if(token){state.token=token;sessionStorage.setItem('crowd_token',token);}
      state.user=first(val(data,['user.name','user.email','email','username']),email);sessionStorage.setItem('crowd_user',state.user);
      if(!token) throw new Error('Login succeeded, but the API response did not include a JWT token.');
      state.busy=false;state.page='overview';await loadSites();startSocket();render();loadDashboard();
    } catch(err) { state.busy=false;state.error=err.message.includes('Failed to fetch')?'Unable to reach the authentication service. Check the API connection and try again.':err.message;renderLogin(); }
  }

  const asNumber = (o,keys) => { const n=Number(val(o,keys));return Number.isFinite(n)?n:null; };
  function utcRange(fromDate, toDate=fromDate) {
    const start=new Date(`${fromDate}T00:00:00`);
    const end=new Date(`${toDate}T00:00:00`);end.setDate(end.getDate()+1);
    return {fromUtc:start.getTime(),toUtc:end.getTime()-1};
  }
  function sitesFrom(response) {
    const data=unwrap(response);const rows=Array.isArray(data)?data:first(val(data,['sites','items','results']),[]);
    return Array.isArray(rows)?rows.map(s=>({id:first(val(s,['siteId','id','_id']),''),name:first(val(s,['siteName','name','label']),String(val(s,['siteId','id','_id'])||'Site'))})).filter(s=>s.id):[];
  }
  async function loadSites() {
    try {
      state.sites=sitesFrom(await request('/sites',{method:'GET'}));
      if(!state.siteId||!state.sites.some(s=>String(s.id)===String(state.siteId)))state.siteId=state.sites[0]?.id||cfg.siteId||'';
      if(!state.siteId)notify('No site is available for this account. Ask the assessment contact for an assigned site.','error');
    } catch(e) {
      state.sites=[];state.siteId=cfg.siteId||'';
      if(!state.siteId)notify(`Could not load sites: ${e.message}`,'error');
    }
  }
  async function loadDashboard() {
    state.loading=true;state.error='';render();
    if(!state.siteId){state.loading=false;render();return;}
    const payload={siteId:state.siteId,...utcRange(state.date)};
    const jobs=[['dwell','/analytics/dwell'],['footfall','/analytics/footfall'],['occupancySeries','/analytics/occupancy'],['demographics','/analytics/demographics']];
    const results=await Promise.allSettled(jobs.map(([,path])=>request(path,{body:payload})));
    results.forEach((r,i)=>{ if(r.status==='fulfilled') state[jobs[i][0]]=unwrap(r.value); else state[jobs[i][0]]={_error:r.reason.message}; });
    state.occupancy=state.liveHistory.at(-1)?.count ?? state.occupancy ?? seriesData(state.occupancySeries).at(-1)?.value ?? val(state.occupancySeries,['currentOccupancy','current','occupancy']);
    state.loading=false;render();
  }
  function seriesData(raw) {
    const arr=Array.isArray(raw)?raw:first(val(raw,['series','timeline','items','buckets','hourly','hourlyOccupancy','occupancyByHour','occupancy','data']),[]);if(!Array.isArray(arr))return [];
    return arr.map((r,i)=>({label:first(val(r,['label','time','timestamp','date','hour','bucketStartUtc','hourStartUtc','bucketStart']),String(i+1)),value:typeof r==='number'?r:asNumber(r,['value','count','occupancy','total','visitors','averageOccupancy','avgOccupancy','occupancyCount','peoplePresent','averagePresence','averageCount','peopleCount','avgPeopleCount','avgPeople','occupancyAverage','avgOccupancyCount','meanOccupancy'])})).filter(point=>point.value!==null);
  }
  function lineChart(raw, color='#5478f5', fill=true) {
    const data=seriesData(raw).slice(-24); if(!data.length)return `<div class="chart-empty">${state.loading?'<span class="spinner dark"></span> Loading chart…':'No timeline data for this period'}</div>`;
    const w=640,h=210,p=28,max=Math.max(1,...data.map(d=>d.value));const pts=data.map((d,i)=>`${p+i*(w-2*p)/Math.max(1,data.length-1)},${h-p-(d.value/max)*(h-2*p)}`);const path=pts.join(' ');const area=`${p},${h-p} ${path} ${w-p},${h-p}`;
    return `<svg class="line-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Occupancy trend chart"><defs><linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity=".19"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>${[0,1,2,3].map(i=>`<line x1="${p}" x2="${w-p}" y1="${p+i*(h-2*p)/3}" y2="${p+i*(h-2*p)/3}" stroke="#edf0f5" stroke-dasharray="3 5"/>`).join('')}${fill?`<polygon points="${area}" fill="url(#chart-fill)"/>`:''}<polyline points="${path}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${data.map((d,i)=>`<circle cx="${p+i*(w-2*p)/Math.max(1,data.length-1)}" cy="${h-p-(d.value/max)*(h-2*p)}" r="3.5" fill="white" stroke="${color}" stroke-width="2"/>`).join('')}</svg><div class="chart-axis">${data.filter((_,i)=>i===0||i===data.length-1||i%Math.max(1,Math.floor(data.length/5))===0).map(d=>`<span>${esc(String(d.label).slice(0,12))}</span>`).join('')}</div>`;
  }
  function occupancyChart() { const raw=state.occupancySeries; const data=seriesData(raw); if(!data.length)return lineChart(raw); return lineChart(raw); }
  function demoChart() {
    const d=state.demographics||{};const rows=Array.isArray(d)?d:first(val(d,['series','timeline','items','records','buckets','hourly','data']),[]);const maleKeys=['male','maleCount','Male','gender.male','counts.male','maleEntries','entriesMale','maleVisitors','countMale'];const femaleKeys=['female','femaleCount','Female','gender.female','counts.female','femaleEntries','entriesFemale','femaleVisitors','countFemale'];const maleRows=Array.isArray(rows)?rows.reduce((n,r)=>n+(asNumber(r,maleKeys)||0),0):0;const femaleRows=Array.isArray(rows)?rows.reduce((n,r)=>n+(asNumber(r,femaleKeys)||0),0):0;const male=asNumber(d,['male','Male','gender.male','counts.male','series.0.male','totals.male'])??maleRows;const female=asNumber(d,['female','Female','gender.female','counts.female','series.0.female','totals.female'])??femaleRows;const total=male+female;const pct=total?Math.round(male/total*100):0;
    if(!total)return `<div class="chart-empty">${state.loading?'<span class="spinner dark"></span> Loading demographics…':'No demographic data available'}</div>`;
    return `<div class="demo-visual"><div class="donut" style="--pct:${pct}%"><div class="donut-label"><strong>${fmt(total)}</strong><span>VISITORS</span></div></div><div class="demo-legend"><div><i class="legend-dot blue"></i><span>Male</span><b>${fmt(male)}</b><small>${pct}%</small></div><div><i class="legend-dot violet"></i><span>Female</span><b>${fmt(female)}</b><small>${100-pct}%</small></div></div></div>`;
  }
  function metricValue(type) { const d=state[type]; if(d?._error)return '—';const keys=type==='occupancy'?['occupancy','currentOccupancy','count','current','value']:type==='footfall'?['footfall','todayFootfall','total','count','value','visitors']:['avgDwellMinutes','averageDwellTime','averageDwell','avgDwellTime','dwellTime','average','value'];return fmt(val(d,keys)??(typeof d==='number'?d:null)); }
  function trendLabel(d) { const raw=first(val(d,['changePercent','change','trend.percentage','comparison.percentage']),null);const diff=Number(raw);return raw===null||raw===''||!Number.isFinite(diff)?'vs. previous day':`${diff>=0?'↑':'↓'} ${Math.abs(diff)}% vs. previous day`; }
  function shell(content) {
    const pageTitle=state.page==='overview'?'Overview':'Crowd entries';
    return `<div class="workspace"><aside class="sidebar"><div class="side-brand"><span class="brand-mark"><i></i><i></i><i></i><i></i></span><span>SENTINEL<small>VENUE INTELLIGENCE</small></span></div><div class="workspace-label">WORKSPACE</div><button class="site-select"><span class="site-icon">⌖</span><span><small>ACTIVE SITE</small><b>${esc(cfg.siteName||'Central Plaza')}</b></span><span class="chevron">⌄</span></button><div class="nav-label">ANALYTICS</div><nav><button class="nav-item ${state.page==='overview'?'active':''}" data-page="overview"><span class="nav-icon">◫</span>Overview</button><button class="nav-item ${state.page==='entries'?'active':''}" data-page="entries"><span class="nav-icon">☷</span>Crowd entries<span class="nav-count">${state.total!==null?fmt(state.total):'↗'}</span></button></nav><div class="side-spacer"></div><div class="sidebar-status"><span class="pulse-dot"></span><div><b>System operational</b><small>All services running</small></div><span class="status-more">···</span></div><div class="side-user"><div class="avatar">${esc((state.user||'U').slice(0,1).toUpperCase())}</div><div><b>${esc(state.user||'Operator')}</b><small>Venue administrator</small></div><button class="logout" aria-label="Sign out" title="Sign out">↗</button></div></aside><section class="main-area"><header class="topbar"><div class="crumb"><span>Workspace</span><i>/</i><b>${pageTitle}</b></div><div class="top-actions"><span class="live-connection ${state.socketState}"><i></i>${state.socketState==='connected'?'Live connected':state.socketState==='connecting'?'Connecting…':'Reconnecting'}</span><button class="icon-button notification" aria-label="Notifications">♧<i></i></button><span class="top-divider"></span><div class="top-date">${new Date().toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})}</div><div class="avatar small">${esc((state.user||'U').slice(0,1).toUpperCase())}</div></div></header>${content}<footer class="main-footer"><span>© 2025 Sentinel Technologies</span><span><b class="pulse-dot"></b> Data refreshes in real time <i>·</i> Last updated ${new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}</span></footer></section></div>`;
  }
  function overview() {
    const occupancy=metricValue('occupancy'),footfall=metricValue('footfall'),dwell=metricValue('dwell');
    return `<div class="content"><div class="page-heading"><div><div class="eyebrow">MONDAY, ${new Date().toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'}).toUpperCase()}</div><h1>Good ${new Date().getHours()<12?'morning':new Date().getHours()<18?'afternoon':'evening'}, ${esc((state.user||'Operator').split(/[ @]/)[0])} <span>✦</span></h1><p>Here’s what’s happening across your venue today.</p></div><div class="heading-actions"><label class="date-control"><span>▦</span><input type="date" value="${state.date}" aria-label="Dashboard date" /></label><button class="icon-button refresh" title="Refresh dashboard" aria-label="Refresh dashboard">↻</button></div></div>${state.lastAlert?`<div class="alert-banner"><span class="alert-mark">!</span><div><b>${esc(state.lastAlert.type||'Movement alert')}</b><span>${esc(state.lastAlert.message||`${state.lastAlert.action||'Movement'} recorded${state.lastAlert.zone?` in ${state.lastAlert.zone}`:''}`)}</span></div><time>Just now</time><button aria-label="Dismiss alert" class="dismiss-alert">×</button></div>`:''}<div class="metric-grid"><article class="metric-card primary-metric"><div class="metric-top"><span>LIVE OCCUPANCY</span><span class="metric-icon occupancy-icon">◉</span></div><div class="metric-value">${occupancy}<span class="live-tag"><i></i> LIVE</span></div><div class="metric-foot"><span class="metric-note">People currently inside</span><span class="metric-trend positive">↗ Live count</span></div><div class="metric-spark"><svg viewBox="0 0 150 34" preserveAspectRatio="none"><path d="M0 28 C18 27 22 17 39 20S65 28 78 16 98 18 110 10 130 15 150 3"/></svg></div></article><article class="metric-card"><div class="metric-top"><span>TODAY’S FOOTFALL</span><span class="metric-icon footfall-icon">↗</span></div><div class="metric-value">${footfall}</div><div class="metric-foot"><span class="metric-note">Total visitors today</span><span class="metric-trend ${String(trendLabel(state.footfall)).startsWith('↓')?'negative':'positive'}">${esc(trendLabel(state.footfall))}</span></div><div class="metric-mini-bars">${[4,7,5,9,6,11,8,13,10,15,11,17].map(h=>`<i style="height:${h*2}px"></i>`).join('')}</div></article><article class="metric-card"><div class="metric-top"><span>AVG. DWELL TIME</span><span class="metric-icon dwell-icon">◷</span></div><div class="metric-value">${dwell}<small>${dwell==='—'?'':'min'}</small></div><div class="metric-foot"><span class="metric-note">Average time on site</span><span class="metric-trend">${esc(trendLabel(state.dwell))}</span></div><div class="dwell-track"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></article></div><div class="dashboard-grid"><article class="panel occupancy-panel"><div class="panel-head"><div><h2>Occupancy over time</h2><p>Real-time visitor presence throughout the day</p></div><button class="select-control">Today <span>⌄</span></button></div><div class="chart-legend"><span><i class="legend-line"></i>Occupancy</span><span class="chart-unit">PEOPLE</span></div><div class="chart-wrap">${occupancyChart()}</div></article><article class="panel demographics-panel"><div class="panel-head"><div><h2>Visitor demographics</h2><p>Gender distribution today</p></div><button class="more-button" aria-label="More options">···</button></div>${demoChart()}<div class="demographic-caption"><span>Based on today’s visitor data</span><span class="caption-dot"></span></div></article><article class="panel activity-panel"><div class="panel-head"><div><h2>Live activity</h2><p>Recent movement across your venue</p></div><span class="activity-live"><i></i> LIVE</span></div><div class="activity-list">${state.liveHistory.length?state.liveHistory.slice(-4).reverse().map(item=>`<div class="activity-row"><span class="activity-icon ${String(item.action||'entry').toLowerCase()==='exit'?'exit':''}">${String(item.action||'entry').toLowerCase()==='exit'?'↗':'↙'}</span><div><b>${esc(item.action||'Occupancy update')} <span>${esc(item.zone||'')}</span></b><small>${esc(item.site||cfg.siteName||'Central Plaza')}</small></div><time>${esc(item.time||'Just now')}</time></div>`).join(''):`<div class="activity-empty"><div class="activity-empty-icon">◷</div><b>All caught up</b><span>New entries and exits will appear here instantly.</span></div>`}</div><button class="text-button" data-page="entries">View all crowd entries <span>→</span></button></article></div>${Object.values([state.occupancy,state.footfall,state.dwell,state.demographics]).some(x=>x?._error)?'<div class="data-notice">Some analytics could not be loaded. Check your connection and refresh to try again.</div>':''}</div>`;
  }
  function getEntries(raw) {const d=unwrap(raw);return {items:first(val(d,['records','items','entries','results','data']),Array.isArray(d)?d:[]),total:asNumber(d,['totalRecords','total','totalCount','count','pagination.total']),pages:asNumber(d,['totalPages','pagination.totalPages'])};}
  async function loadEntries() {
    state.loading=true;render();const {search,status,from,to}=state.filters;
    if(!state.siteId){state.loading=false;render();notify('Select a site before loading visitor records.','error');return;}
    const range=from&&to?utcRange(from,to):from?utcRange(from):to?utcRange(to):utcRange(state.date);
    const body={siteId:state.siteId,...range,pageSize:state.pageSize,pageNumber:state.pageNo};
    try {const r=await request('/analytics/entry-exit',{body});const got=getEntries(r);state.entries=Array.isArray(got.items)?got.items:[];state.total=got.total??(state.entries.length===state.pageSize?null:(state.pageNo-1)*state.pageSize+state.entries.length);state.totalPages=got.pages;}
    catch(e){state.entries=[];state.total=null;notify(`Could not load entries: ${e.message}`,'error');}
    state.loading=false;render();
  }
  function formatDate(d) {if(!d)return '—';const x=new Date(d);return Number.isNaN(+x)?String(d):x.toLocaleString([], {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});}
  function entriesPage() {
    const visibleEntries=state.entries.filter(r=>{const name=String(first(val(r,['personName','visitorName','name','personId','visitorId','id']),''));const exit=first(val(r,['exitUtc','exitLocal','exitTime','exit','checkOut','exitAt']),null);return (!state.filters.search||name.toLowerCase().includes(state.filters.search.toLowerCase()))&&(state.filters.status==='all'||(state.filters.status==='inside'&&!exit)||(state.filters.status==='exited'&&!!exit));});
    const rows=visibleEntries.map((r,i)=>{const name=first(val(r,['personName','visitorName','name','personId','visitorId','id']),'Unknown visitor'),gender=first(val(r,['gender','visitor.gender']),'—'),entry=first(val(r,['entryLocal','entryUtc','entryTime','entry','checkIn','entryAt']),null),exit=first(val(r,['exitLocal','exitUtc','exitTime','exit','checkOut','exitAt']),null),dwell=first(val(r,['dwellMinutes','dwellTime','duration','dwell']),null),status=exit?'Exited':'Inside';return `<tr><td><div class="visitor-cell"><span class="visitor-avatar avatar-${i%5}">${esc(String(name).split(/\s/).map(p=>p[0]).join('').slice(0,2).toUpperCase())}</span><span><b>${esc(name)}</b><small>VIS-${esc(first(val(r,['personId','visitorId','id']),String(i+1).padStart(4,'0')))}</small></span></div></td><td><span class="gender-pill">${esc(gender)}</span></td><td>${esc(formatDate(entry))}</td><td>${esc(formatDate(exit))}</td><td><span class="dwell-pill">◷ &nbsp;${esc(dwell??'—')} ${dwell===null?'':'min'}</span></td><td><span class="status-pill ${exit?'exited':'inside'}"><i></i>${status}</span></td></tr>`;}).join('');
    const pages=state.total===null?null:Math.max(1,Math.ceil(state.total/state.pageSize));
    return `<div class="content entries-content"><div class="page-heading"><div><div class="eyebrow">VISITOR LOG</div><h1>Crowd entries</h1><p>Track visitor movement and dwell time across your venue.</p></div><button class="export-button" id="export">↓ &nbsp; Export CSV</button></div><article class="panel entries-panel"><div class="entries-toolbar"><div class="entries-title"><h2>Entry &amp; exit records</h2><span class="record-count">${state.total===null?'':fmt(state.total)+' records'}</span></div><div class="entry-filters"><label class="search-control"><span>⌕</span><input id="search" value="${esc(state.filters.search)}" placeholder="Search visitors…" /></label><select id="status" aria-label="Filter by status"><option value="all" ${state.filters.status==='all'?'selected':''}>All visitors</option><option value="inside" ${state.filters.status==='inside'?'selected':''}>Currently inside</option><option value="exited" ${state.filters.status==='exited'?'selected':''}>Exited</option></select><button class="filter-button" id="date-filter">▦ <span>Date range</span></button></div></div><div class="table-scroll"><table><thead><tr><th>VISITOR</th><th>GENDER</th><th>ENTRY TIME</th><th>EXIT TIME</th><th>DWELL TIME</th><th>STATUS</th></tr></thead><tbody>${rows||`<tr><td colspan="6"><div class="table-empty">${state.loading?'<span class="spinner dark"></span> Loading visitor records…':'<span class="empty-icon">☷</span><b>No visitor records found</b><span>Try adjusting your search or date filters.</span>'}</div></td></tr>`}</tbody></table></div><div class="table-footer"><span>Showing ${state.entries.length?((state.pageNo-1)*state.pageSize+1):0}–${(state.pageNo-1)*state.pageSize+state.entries.length}${state.total!==null?` of ${fmt(state.total)} records`:''}</span><div class="pagination"><button class="page-btn" id="prev" ${state.pageNo<=1?'disabled':''}>← <span>Previous</span></button><span class="page-number">${state.pageNo}${pages?` / ${pages}`:''}</span><button class="page-btn" id="next" ${state.entries.length<state.pageSize||pages&&state.pageNo>=pages?'disabled':''}><span>Next</span> →</button></div></div></article><div class="entries-footnote"><span class="footnote-icon">ⓘ</span> Visitor records are updated automatically as movement is detected.</div></div>`;
  }
  function render() {
    if(!state.token){renderLogin();return;}
    app.innerHTML=shell(state.page==='overview'?overview():entriesPage());
    if(state.page==='overview'){
      const selectedDate=new Date(`${state.date}T12:00:00`);
      const dateLabel=document.querySelector('.page-heading .eyebrow');
      if(dateLabel)dateLabel.textContent=selectedDate.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'}).toUpperCase();
    }
    const activeSite=state.sites.find(s=>String(s.id)===String(state.siteId));
    const siteLabel=document.querySelector('.site-select b');
    if(siteLabel)siteLabel.textContent=activeSite?.name||cfg.siteName||'Select a site';
    document.querySelector('.site-select')?.addEventListener('click',()=>{
      if(!state.sites.length){const manual=prompt('Enter the siteId from the Sites API',state.siteId||'');if(manual){state.siteId=manual;state.socket?.disconnect();state.socket=null;startSocket();render();loadDashboard();}return;}
      const choices=state.sites.map((s,i)=>`${i+1}. ${s.name} (${s.id})`).join('\n');
      const current=state.sites.findIndex(s=>String(s.id)===String(state.siteId));
      const answer=prompt(`Choose a site by number:\n${choices}`,String(current+1));const index=Number(answer)-1;
      if(Number.isInteger(index)&&state.sites[index]){state.siteId=state.sites[index].id;state.socket?.disconnect();state.socket=null;startSocket();state.pageNo=1;render();loadDashboard();if(state.page==='entries')loadEntries();}
    });
    document.querySelectorAll('[data-page]').forEach(el=>el.addEventListener('click',()=>{const page=el.dataset.page;if(page===state.page){return;}state.page=page;render();if(page==='entries')loadEntries();}));
    document.querySelector('.logout')?.addEventListener('click',logout);
    document.querySelector('.refresh')?.addEventListener('click',loadDashboard);
    document.querySelector('.date-control input')?.addEventListener('change',e=>{state.date=e.target.value;loadDashboard();});
    document.querySelector('.dismiss-alert')?.addEventListener('click',()=>{state.lastAlert=null;render();});
    document.querySelector('#status')?.addEventListener('change',e=>{state.filters.status=e.target.value;state.pageNo=1;loadEntries();});
    document.querySelector('#search')?.addEventListener('keydown',e=>{if(e.key==='Enter'){state.filters.search=e.target.value;state.pageNo=1;loadEntries();}});
    document.querySelector('#prev')?.addEventListener('click',()=>{state.pageNo=Math.max(1,state.pageNo-1);loadEntries();});
    document.querySelector('#next')?.addEventListener('click',()=>{state.pageNo++;loadEntries();});
    document.querySelector('#date-filter')?.addEventListener('click',()=>{const from=prompt('Start date (YYYY-MM-DD)',state.filters.from),to=prompt('End date (YYYY-MM-DD)',state.filters.to);if(from!==null&&to!==null){state.filters.from=from;state.filters.to=to;state.pageNo=1;loadEntries();}});
    document.querySelector('#export')?.addEventListener('click',exportCsv);
  }
  function exportCsv(){const headers=['Visitor','Gender','Entry time','Exit time','Dwell time'];const rows=state.entries.map(r=>[val(r,['personName','visitorName','name','visitor.name','personId','visitorId','id']),val(r,['gender','visitor.gender']),val(r,['entryLocal','entryUtc','entryTime','entry','checkIn','entryAt']),val(r,['exitLocal','exitUtc','exitTime','exit','checkOut','exitAt']),val(r,['dwellMinutes','dwellTime','duration','dwell'])]);const csv=[headers,...rows].map(row=>row.map(v=>`"${String(v??'').replaceAll('"','""')}"`).join(',')).join('\r\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download=`crowd-entries-${state.date}.csv`;a.click();URL.revokeObjectURL(a.href);}
  function logout(){state.socket?.disconnect();state.socket=null;state.token='';state.user='';sessionStorage.removeItem('crowd_token');sessionStorage.removeItem('crowd_user');state.page='overview';render();}
  function belongsToSelectedSite(payload) {
    const id=first(val(payload,['siteId','site.id','site.siteId']),null);
    if(id!==null&&state.siteId&&String(id)!==String(state.siteId))return false;
    const rawSite=first(val(payload,['siteName','site.name','site']),null);
    const name=typeof rawSite==='string'?rawSite:val(rawSite,['name','siteName']);
    const active=state.sites.find(s=>String(s.id)===String(state.siteId));
    if(name&&active?.name&&String(name).trim().toLowerCase()!==String(active.name).trim().toLowerCase())return false;
    return true;
  }
  function startSocket(){
    if(!state.token||state.socket||!window.io)return;
    const socketUrl=cfg.socketUrl||new URL(apiBase,location.href).origin;
    state.socket=window.io(socketUrl,{path:cfg.socketPath||'/socket.io',transports:cfg.socketTransports||['websocket','polling'],auth:{token:state.token,...(state.siteId?{siteId:state.siteId}:{})},reconnection:true,reconnectionAttempts:Infinity,reconnectionDelay:1000,reconnectionDelayMax:10000,timeout:10000});
    state.socket.on('connect',()=>{state.socketState='connected';render();});
    state.socket.on('disconnect',()=>{state.socketState='connecting';render();});
    state.socket.on('connect_error',()=>{state.socketState='reconnecting';render();});
    const forSelectedSite=handler=>payload=>{if(belongsToSelectedSite(unwrap(payload)))handler(payload);};
    const onOccupancy=(payload={})=>{const data=unwrap(payload);const count=asNumber(data,['occupancy','count','currentOccupancy','value','total']);if(count!==null){state.occupancy=count;state.liveHistory.push({count,action:'Occupancy update',zone:val(data,['zoneName','zone.name','zone']),time:'Just now'});state.liveHistory=state.liveHistory.slice(-12);render();}};
    const onAlert=(payload={})=>{const d=unwrap(payload),action=first(val(d,['action','type','event']),'Movement');const zone=val(d,['zoneName','zone.name','zone']);const site=val(d,['siteName','site.name','site']);const severity=val(d,['severity']);const message=first(val(d,['message','description']),`${action} recorded${zone?` in ${zone}`:''}${site?` · ${site}`:''}`);const item={...d,action,zone,site,message,type:`${severity?severity+' · ':''}${action}`};state.lastAlert=item;state.liveHistory.push({...item,time:'Just now'});state.liveHistory=state.liveHistory.slice(-12);render();if(String(severity).toLowerCase()==='high'||String(severity).toLowerCase()==='critical')notify(message,'warning');};
    (cfg.events?.occupancy||'liveOccupancy').split(',').map(s=>s.trim()).filter(Boolean).forEach(name=>state.socket.on(name,forSelectedSite(onOccupancy)));
    (cfg.events?.alert||'alert').split(',').map(s=>s.trim()).filter(Boolean).forEach(name=>state.socket.on(name,forSelectedSite(onAlert)));
    state.socket.on('entry',forSelectedSite(p=>onAlert({...p,action:'Entry'})));state.socket.on('exit',forSelectedSite(p=>onAlert({...p,action:'Exit'})));
  }
  if(state.token){render();(async()=>{await loadSites();startSocket();render();loadDashboard();})();}else renderLogin();
})();
