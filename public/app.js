
const $=s=>document.querySelector(s),app=$('#app');
const readTabUser=()=>{try{return JSON.parse(sessionStorage.getItem('u')||'null')}catch{return null}};
let user=readTabUser(),cur='NGN',config={agentFeeRate:.1,listingFee:0};
const savedListingIds=new Set();
const savedTheme=localStorage.getItem('crib-theme');
document.documentElement.dataset.theme=savedTheme||((matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light');
document.querySelector('meta[name="theme-color"]').content=document.documentElement.dataset.theme==='dark'?'#101812':'#12372B';
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',event=>{if(!localStorage.getItem('crib-theme')){document.documentElement.dataset.theme=event.matches?'dark':'light';document.querySelector('meta[name="theme-color"]').content=event.matches?'#101812':'#12372B'}});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const normalizeListingPage=data=>{
  if(Array.isArray(data))return {listings:data,total:data.length,legacy:true};
  if(data&&Array.isArray(data.listings))return {listings:data.listings,total:Number.isFinite(Number(data.total))?Number(data.total):data.listings.length,legacy:false};
  throw new Error('The listings service returned an unexpected response. Please refresh and try again.');
};
const money=n=>new Intl.NumberFormat('en',{style:'currency',currency:cur,maximumFractionDigits:0}).format(n);
const initials=name=>String(name||'CRIB').trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('').toUpperCase();
const roleName=role=>role==='landlord'?'Landlord':role==='admin'?'Admin':'Tenant';
const notify=(message,type='info')=>{let region=$('#toast-region');if(!region){region=document.createElement('div');region.id='toast-region';region.className='toast-region';region.setAttribute('aria-live','polite');document.body.append(region)}const toast=document.createElement('div');toast.className=`toast ${type}`;toast.textContent=String(message);region.append(toast);setTimeout(()=>{toast.classList.add('leaving');setTimeout(()=>toast.remove(),220)},3600)};
let activeThreadPoll=null,activeGalleryKeyHandler=null,inboxRenderVersion=0;
function askConfirm(message,confirmText='Confirm'){
  let dialog=$('#crib-confirm');if(!dialog){dialog=document.createElement('dialog');dialog.id='crib-confirm';dialog.className='confirm-dialog';dialog.innerHTML='<form method="dialog"><h2>Confirm action</h2><p id="confirm-copy"></p><div class="confirm-actions"><button value="cancel" class="ghost">Cancel</button><button value="confirm" id="confirm-action">Confirm</button></div></form>';document.body.append(dialog)}
  dialog.querySelector('#confirm-copy').textContent=message;dialog.querySelector('#confirm-action').textContent=confirmText;
  return new Promise(resolve=>{dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true});dialog.showModal()});
}
app.addEventListener('invalid',event=>{const field=event.target;if(!(field instanceof HTMLElement))return;field.classList.add('invalid-field');let error=field.nextElementSibling;if(!error?.classList.contains('field-error')){error=document.createElement('small');error.className='field-error';error.setAttribute('role','alert');field.insertAdjacentElement('afterend',error)}error.textContent=field.validationMessage;field.addEventListener('input',()=>{if(field.validity.valid){field.classList.remove('invalid-field');error.remove()}},{once:true});setTimeout(()=>field.classList.remove('invalid-field'),1800)},true);
function labelUnlabelledControls(){app.querySelectorAll('input:not([type=hidden]),select,textarea').forEach(control=>{if(control.labels?.length||control.hasAttribute('aria-label')||control.hasAttribute('aria-labelledby'))return;const fallback=control.getAttribute('placeholder')||control.name.replace(/[_-]+/g,' ');if(fallback)control.setAttribute('aria-label',fallback)})}
async function api(p,o={}){
  const h={'X-CRIB-Tab-Session':'1'};if(user?.id)h['X-CRIB-Tab-User']=String(user.id);if(sessionStorage.t)h.Authorization='Bearer '+sessionStorage.t;if(!['GET','HEAD','OPTIONS'].includes(String(o.method||'GET').toUpperCase()))h['X-Requested-With']='XMLHttpRequest';
  if(o.body&&!(o.body instanceof FormData)){h['Content-Type']='application/json';o.body=JSON.stringify(o.body)}
  const r=await fetch('/api'+p,{...o,credentials:'same-origin',headers:h}),d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(d.error||'Something went wrong');return d}
const nav=()=>{
  const root=$('#nav');
  root.innerHTML=`<a class=logo href="#/">CR<i>I</i>B</a><button type=button class=theme-toggle id=theme-toggle aria-label="Switch to ${document.documentElement.dataset.theme==='dark'?'light':'dark'} mode">${document.documentElement.dataset.theme==='dark'?'☀':'◐'}</button><button type=button class=nav-toggle id=nav-toggle aria-label="Open navigation" aria-expanded="false" aria-controls="nav-links">☰</button><div class=nav-links id=nav-links>`+(user?
    `${user.role==='landlord'?'<a href="#/dash">My listings</a><a href="#/inbox">Messages</a><a href="#/new">List a property</a>':'<a href="#/inbox">My inbox</a>'}<a class=account-chip href="#/profile" aria-label="My profile, ${roleName(user.role)}"><span class=account-avatar>${esc(initials(user.name))}</span><span class=account-label><strong>${esc(user.name||'My profile')}</strong><small>${roleName(user.role)}</small></span></a><a href="#" id=out>Log out</a>`:
    `<a href="#/login">Log in / Sign up</a>`)+(user?.role==='admin'?`<a href="#/admin">Admin review</a>`:'')+`</div>`;
  const toggle=$('#nav-toggle');
  toggle.onclick=()=>{const opened=root.classList.toggle('menu-open');toggle.setAttribute('aria-expanded',String(opened));toggle.setAttribute('aria-label',opened?'Close navigation':'Open navigation');toggle.textContent=opened?'×':'☰'};
  $('#nav-links').addEventListener('click',event=>{if(event.target.closest('a')){root.classList.remove('menu-open');toggle.setAttribute('aria-expanded','false')}});
  $('#theme-toggle').onclick=()=>{const theme=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=theme;localStorage.setItem('crib-theme',theme);document.querySelector('meta[name="theme-color"]').content=theme==='dark'?'#101812':'#12372B';$('#theme-toggle').textContent=theme==='dark'?'☀':'◐';$('#theme-toggle').setAttribute('aria-label',`Switch to ${theme==='dark'?'light':'dark'} mode`)};
};
const card=l=>`<article class=card><button type=button class="save-heart ${savedListingIds.has(Number(l.id))?'is-saved':''}" data-save-card="${l.id}" aria-label="${savedListingIds.has(Number(l.id))?'Remove saved listing':'Save listing'}" aria-pressed="${savedListingIds.has(Number(l.id))}">${savedListingIds.has(Number(l.id))?'♥':'♡'}</button><a class=card-main href="#/listing/${l.id}">${l.images[0]?`<img class=ph src="${esc(l.images[0])}" alt="${esc(l.title)}" loading=lazy decoding=async>`:'<div class=ph>No photo</div>'}
<div class=b><div class=price>${money(l.price)} <small>/ year</small></div><div><b>${esc(l.title)}</b></div>
<div class=mut>${esc(l.area)}${l.area&&l.city?', ':''}${esc(l.city)} · ${l.bedrooms} bed · ${l.bathrooms} bath</div>
${l.verified?'<span class="tag v" title="CRIB manually reviewed submitted documents; ownership is not independently guaranteed">Documents reviewed</span>':''} ${l.price_flag?'<span class="tag">Price far below area average</span>':''}${l.area_average?`<small class=mut>Area average ${money(l.area_average)} / year</small>`:''}</div></a><a class=commute-check data-destination="${esc(l.latitude&&l.longitude?`${l.latitude},${l.longitude}`:[l.area,l.city].filter(Boolean).join(', '))}" target=_blank rel=noopener>Check commute time in Maps</a></article>`;

function galleryHTML(images,title){
  if(!images.length)return '<div class="ph gallery-empty">No photos</div>';
  return `<section class=gallery id=property-gallery aria-label="Property photos"><div class=gallery-stage><button type=button class=gallery-image id=gallery-image aria-label="Open photo fullscreen"><img id=gallery-active src="${esc(images[0])}" alt="${esc(title)} photo 1 of ${images.length}" fetchpriority=high></button><button type=button class="gallery-arrow previous" id=gallery-prev aria-label="Previous photo">‹</button><button type=button class="gallery-arrow next" id=gallery-next aria-label="Next photo">›</button><span class=gallery-count id=gallery-count>1 / ${images.length}</span></div><div class=gallery-thumbnails role=group aria-label="Choose a property photo">${images.map((image,index)=>`<button type=button class="gallery-thumb ${index===0?'active':''}" data-gallery-index="${index}" aria-label="Show photo ${index+1}" aria-pressed="${index===0}"><img src="${esc(image)}" alt="" loading="lazy" decoding="async"></button>`).join('')}</div><div class=lightbox id=gallery-lightbox hidden role=dialog aria-modal=true aria-label="Full screen property photos"><button type=button class=lightbox-close aria-label="Close photo viewer">×</button><button type=button class="gallery-arrow previous" data-lightbox-prev aria-label="Previous photo">‹</button><img id=lightbox-image src="${esc(images[0])}" alt="${esc(title)} photo 1 of ${images.length}"><button type=button class="gallery-arrow next" data-lightbox-next aria-label="Next photo">›</button><span id=lightbox-count>1 / ${images.length}</span></div></section>`;
}
function setupGallery(images,title){
  if(!images.length)return;
  let index=0,startX=0;
  const active=$('#gallery-active'),count=$('#gallery-count'),lightbox=$('#gallery-lightbox'),lightboxImage=$('#lightbox-image'),thumbs=[...document.querySelectorAll('[data-gallery-index]')];
  const show=next=>{index=(next+images.length)%images.length;active.src=images[index];active.alt=`${title} photo ${index+1} of ${images.length}`;count.textContent=`${index+1} / ${images.length}`;lightboxImage.src=images[index];lightboxImage.alt=active.alt;$('#lightbox-count').textContent=count.textContent;thumbs.forEach((thumb,i)=>{thumb.classList.toggle('active',i===index);thumb.setAttribute('aria-pressed',String(i===index))})};
  $('#gallery-prev').onclick=()=>show(index-1);$('#gallery-next').onclick=()=>show(index+1);
  thumbs.forEach(thumb=>thumb.onclick=()=>show(Number(thumb.dataset.galleryIndex)));
  $('#gallery-image').onclick=()=>{lightbox.hidden=false;document.body.classList.add('lightbox-open');$('.lightbox-close').focus()};
  $('.lightbox-close').onclick=()=>{lightbox.hidden=true;document.body.classList.remove('lightbox-open');$('#gallery-image').focus()};
  lightbox.addEventListener('keydown',event=>{if(event.key!=='Tab')return;const controls=[...lightbox.querySelectorAll('button:not(:disabled)')],first=controls[0],last=controls[controls.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}});
  $('[data-lightbox-prev]').onclick=()=>show(index-1);$('[data-lightbox-next]').onclick=()=>show(index+1);
  $('#property-gallery').addEventListener('touchstart',event=>{startX=event.changedTouches[0].clientX},{passive:true});
  $('#property-gallery').addEventListener('touchend',event=>{const delta=event.changedTouches[0].clientX-startX;if(Math.abs(delta)>45)show(index+(delta<0?1:-1))},{passive:true});
  activeGalleryKeyHandler=event=>{if(event.key==='Escape'&&!lightbox.hidden){$('.lightbox-close').click();return}if(!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)&&(event.key==='ArrowRight'||event.key==='ArrowLeft'))show(index+(event.key==='ArrowRight'?1:-1))};
  document.addEventListener('keydown',activeGalleryKeyHandler);
}
function bindCardFavorites(root){root.querySelectorAll('[data-save-card]').forEach(button=>button.onclick=async()=>{
  if(!user){notify('Log in to save this home.','info');location.hash='#/login';return}
  const id=Number(button.dataset.saveCard),wasSaved=savedListingIds.has(id);wasSaved?savedListingIds.delete(id):savedListingIds.add(id);button.classList.toggle('is-saved',!wasSaved);button.setAttribute('aria-pressed',String(!wasSaved));button.setAttribute('aria-label',wasSaved?'Save listing':'Remove saved listing');button.textContent=wasSaved?'\u2661':'\u2665';
  try{await api(`/favorites/${id}`,{method:wasSaved?'DELETE':'POST'});notify(wasSaved?'Removed from saved homes.':'Saved to your homes.','success')}
  catch(error){wasSaved?savedListingIds.add(id):savedListingIds.delete(id);button.classList.toggle('is-saved',wasSaved);button.setAttribute('aria-pressed',String(wasSaved));button.setAttribute('aria-label',wasSaved?'Remove saved listing':'Save listing');button.textContent=wasSaved?'\u2665':'\u2661';notify(error.message,'error')}
})}

async function home(){
  app.innerHTML=`<section class=hero><div class=hero-copy><span class=eyebrow>Find a place. Meet the owner.</span><h1>A home you love. <em>No middleman.</em></h1><p>Connect with landlords directly, ask questions, and arrange a viewing without paying an agent to stand between you.</p><div class=hero-proof><span>Talk directly to landlords</span><span>No agent commission</span></div></div>
  <div class=hero-art aria-hidden=true><div class=hero-orbit></div><div class=hero-house><div class=house-icon><svg viewBox="0 0 100 100" width="92" height="92" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 47 50 18l35 29v39H15z"/><path d="M39 86V58h22v28M25 49h50"/><path d="M69 31V20h10v20"/></svg></div><div class=house-caption><div><strong>Your next chapter</strong><small>Starts with a direct hello</small></div><span class="tag v">0% agent fee</span></div></div><div class=zero-fee><b>Keep more</b><span>for your new home</span></div></div></section>
  <form id=f class=filters><button type=button class="mobile-filter-toggle ghost" id=filter-toggle aria-expanded="false">Search and filters <span aria-hidden="true">＋</span></button><div class=filter-controls><input name=q placeholder="Area or keyword" aria-label="Area or keyword"><input name=city placeholder="City" aria-label="City">
  <select name=type aria-label="Property type"><option value="">Any type</option><option>Apartment</option><option>House</option><option>Room</option><option>Studio</option></select>
  <input name=min type=number min=0 placeholder="Min yearly rent" aria-label="Minimum yearly rent"><input name=max type=number min=0 placeholder="Max yearly rent" aria-label="Maximum yearly rent"><select name=beds aria-label="Minimum bedrooms"><option value="">Any beds</option><option value=1>1+</option><option value=2>2+</option><option value=3>3+</option></select><label class=sort-field>Sort by<select name=sort aria-label="Sort listings"><option value="newest">Newest</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option></select></label><button>Search homes</button>
  <details class=advanced-filters><summary>Filter by everyday essentials</summary><div class=advanced-filter-grid><input name=power placeholder="Power supply"><input name=water placeholder="Water source"><input name=internet placeholder="Internet options"><input name=security placeholder="Security"><input name=flooding placeholder="Flood history"><input name=noise placeholder="Noise level"></div></details></div></form><div id=filter-chips class=filter-chips aria-live="polite"></div><div class=save-search-row>${user?.role==='tenant'?`<label><input type=checkbox name=alert-channel value=email checked> Email</label><label><input type=checkbox name=alert-channel value=sms> SMS</label><label><input type=checkbox name=alert-channel value=whatsapp> WhatsApp</label><button type=button id=save-search>Save search alerts</button><small>${config.alertWebhook?'Outbound alerts configured':'In-app alerts active; outbound alerts need an ALERT_WEBHOOK_URL.'}</small>`:''}</div><section class=results><div class=results-head><div><span class=eyebrow>Made for direct renting</span><h2>Find a place to call yours</h2></div><label class=commute-origin>Commute from<input id=commute-origin placeholder="Workplace or transit stop" value="${esc(localStorage.getItem('crib-workplace')||'')}"></label></div><div id=g class=grid></div></section>`;
  $('#filter-toggle').onclick=()=>{const opened=$('#f').classList.toggle('filters-open');$('#filter-toggle').setAttribute('aria-expanded',String(opened));$('#filter-toggle span').textContent=opened?'-':'+'};
  const form=$('#f'),grid=$('#g'),chips=$('#filter-chips');let offset=0,loading=false,finished=false,debounce;
  const renderChips=()=>{const labels={min:'Min price',max:'Max price',beds:'Bedrooms',type:'Type',city:'City',q:'Search'};chips.innerHTML=[...form.elements].filter(el=>labels[el.name]&&el.value).map(el=>`<button type=button class=filter-chip data-clear-filter="${el.name}">${labels[el.name]}: ${esc(el.options?el.options[el.selectedIndex].text:el.value)} <span aria-hidden="true">x</span></button>`).join('')};
  const load=async(append=false)=>{if(loading||finished&&append)return;loading=true;if(!append){offset=0;finished=false;grid.innerHTML=Array.from({length:6},()=>'<div class="card skeleton-card"><div class="skeleton skeleton-image"></div><div class=b><div class="skeleton skeleton-line"></div><div class="skeleton skeleton-line short"></div></div></div>').join('')}
    const more=$('#load-more');if(more){more.disabled=true;more.textContent='Loading...'}
    try{const p=new URLSearchParams(new FormData(form));[...p].forEach(([k,v])=>v||p.delete(k));p.set('limit','24');p.set('offset',String(offset));const results=normalizeListingPage(await api('/listings?'+p));
      if(!append)grid.innerHTML='';if(results.listings.length)grid.insertAdjacentHTML('beforeend',results.listings.map(card).join(''));offset+=results.listings.length;finished=results.legacy||offset>=results.total;renderChips();updateCommuteLinks();bindCardFavorites(grid);
      if(!grid.children.length)grid.innerHTML='<div class="empty-state"><strong>No homes match those filters</strong><p>Try widening the price range or clearing a filter.</p><button type=button class=ghost id=clear-filters>Clear filters</button></div>';
      $('#clear-filters')?.addEventListener('click',()=>{form.reset();load()});
    }catch(error){if(!append)grid.innerHTML=`<div class=empty-state><strong>Listings could not load</strong><p>${esc(error.message)}</p><button type=button id=retry-listings>Try again</button></div>`;$('#retry-listings')?.addEventListener('click',()=>load());notify(error.message,'error')}
    finally{loading=false;if(more){more.hidden=finished;more.disabled=false;more.textContent='Load more homes'}}};
  grid.insertAdjacentHTML('afterend','<div class=load-more-wrap><button type=button id=load-more>Load more homes</button></div>');
  if(user){try{const favorites=await api('/favorites');favorites.forEach(listing=>savedListingIds.add(Number(listing.id)))}catch{}}
  form.onsubmit=e=>{e.preventDefault();load()};
  form.oninput=e=>{if(['q','city','min','max','beds'].includes(e.target.name)){clearTimeout(debounce);debounce=setTimeout(()=>load(),300)}};
  form.onchange=e=>{if(e.target.name==='type'||e.target.name==='sort'||['power','water','internet','security','flooding','noise'].includes(e.target.name))load()};
  chips.onclick=e=>{const button=e.target.closest('[data-clear-filter]');if(!button)return;form.elements[button.dataset.clearFilter].value='';load()};
  $('#load-more').onclick=()=>load(true);
  if($('#save-search'))$('#save-search').onclick=async()=>{const values=Object.fromEntries(new FormData(form));values.alert_channels=[...document.querySelectorAll('[name=alert-channel]:checked')].map(input=>input.value);Object.keys(values).forEach(k=>!values[k]&&delete values[k]);try{await api('/saved-searches',{method:'POST',body:{name:values.city||values.q||'My search',filters:values}});notify('Search saved. New matches will appear in your alerts.','success')}catch(e){notify(e.message,'error')}};
  $('#commute-origin').oninput=()=>{localStorage.setItem('crib-workplace',$('#commute-origin').value);updateCommuteLinks()};
  await load()}

function updateCommuteLinks(){document.querySelectorAll('.commute-check').forEach(a=>{const origin=localStorage.getItem('crib-workplace')||'',destination=a.dataset.destination;a.href=`https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}&travelmode=transit`})}

async function listing(id){
  const [l,slots]=await Promise.all([api('/listings/'+id),api('/listings/'+id+'/viewings')]);
  const facts=[['Power supply',l.details.power],['Water source',l.details.water],['Internet',l.details.internet],['Security',l.details.security],['Flood history',l.details.flooding],['Noise',l.details.noise]].filter(([,v])=>v);
  const destination=l.latitude&&l.longitude?`${l.latitude},${l.longitude}`:[l.area,l.city].filter(Boolean).join(', ');
  const shareText=encodeURIComponent(`${l.title} - ${money(l.price)} per year in ${l.area}, ${l.city}. ${location.origin}/#/listing/${l.id}`);
  const slotsUI=slots.filter(s=>s.status==='open').map(s=>`<div class=slot-item><span><strong>${esc(new Date(s.starts_at).toLocaleString())}</strong><small>Viewing at ${esc(l.area)}, ${esc(l.city)}</small></span>${user?.role==='tenant'?`<button data-book-slot="${s.id}">Book viewing</button>`:'<span class=mut>Available to book</span>'}</div>`).join('');
  app.innerHTML=`<div class=two><div>${galleryHTML(l.images,l.title)}
  ${l.videos.length?`<div class=listing-videos>${l.videos.map(v=>`<div><video src="${esc(v)}" controls playsinline preload="metadata" aria-label="Property walkthrough"></video><small>Walkthrough uploaded ${esc(new Date(l.created_at).toLocaleDateString())}</small></div>`).join('')}</div>`:''}
  <h1 style="margin-top:18px">${esc(l.title)}</h1><p class=mut>${esc(l.area)}${l.area&&l.city?', ':''}${esc(l.city)} · ${esc(l.type)} · ${l.bedrooms} bed · ${l.bathrooms} bath</p>
  ${facts.length?`<div class=detail-facts>${facts.map(([label,value])=>`<div class=detail-fact><small>${label}</small><strong>${esc(value)}</strong></div>`).join('')}</div>`:''}
  <p style="white-space:pre-wrap">${esc(l.description)}</p></div>
  <div class=panel style="margin:0"><div class=price>${money(l.price)} <small>/ year</small></div><p>Listed by <a class=landlord-link href="#/profile/${l.landlord_id}">${esc(l.landlord)}</a> ${l.verified?'<span class="tag v" title="CRIB manually reviewed submitted documents; ownership is not independently guaranteed">Documents reviewed</span>':''}</p>${l.verified?'<small class=mut>CRIB manually reviews submitted documents; this does not independently guarantee property ownership.</small>':''}
  ${l.price_flag?`<div class=listing-warning><b>Price check:</b> this listing is far below the ${money(l.area_average)} area average. Never send money before viewing and verifying the property.</div>`:''}
  <div class=listing-actions><a href="https://wa.me/?text=${shareText}" target=_blank rel="noopener">Share on WhatsApp</a><a id=map-route href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}" target=_blank rel="noopener">Map / commute directions</a>${user?'<button type=button class=ghost id=report-listing>Report this listing</button>':''}</div><label class=mut for=workplace>Workplace for directions</label><input id=workplace placeholder="Enter your workplace">
  <section class=feature-panel><h2>Schedule a viewing</h2><div class=slot-list>${slotsUI||'<p class=mut>No viewing times posted yet.</p>'}</div></section>
  ${l.status==='rented'?'<p class=tag>Already rented</p>':!user?`<p>Log in to contact the landlord directly.</p><a class=btn href="#/login">Log in / Sign up</a>`:
  user.role==='tenant'?`${l.phone?`<p>Phone: <b>${esc(l.phone)}</b></p>`:''}<form id=m class=form><textarea name=body rows=4 placeholder="Hi, is this still available? When can I view it?"></textarea>
  <button>Message landlord</button><button type=button class=ghost id=fav>${l.saved?'Remove from saved':'Save listing'}</button><div id=e class=err></div></form>`:'<p class=mut>Landlord accounts can’t send inquiries.</p>'}</div></div>`;
  setupGallery(l.images,l.title);
  if(l.status!=='rented'&&user?.role==='tenant'){const sticky=document.createElement('button');sticky.type='button';sticky.className='mobile-message-bar';sticky.textContent='Message landlord';sticky.onclick=()=>{$('#m')?.scrollIntoView({behavior:'smooth',block:'center'});$('#m textarea')?.focus()};app.append(sticky)}
  else if(l.status!=='rented'&&!user){const sticky=document.createElement('a');sticky.className='mobile-message-bar';sticky.href='#/login';sticky.textContent='Log in to message landlord';app.append(sticky)}
  $('#workplace').onchange=e=>{$('#map-route').href=`https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(e.target.value)}&destination=${encodeURIComponent(destination)}&travelmode=transit`};
  if($('#report-listing'))$('#report-listing').onclick=async e=>{const button=e.currentTarget;if(!await askConfirm('Report this listing for CRIB admin review?','Report listing'))return;button.disabled=true;try{await api(`/listings/${id}/report`,{method:'POST',body:{reason:'Potential scam or inaccurate listing'}});notify('Listing report sent for review.','success')}catch(error){button.disabled=false;notify(error.message,'error')}};
  app.querySelectorAll('[data-book-slot]').forEach(button=>button.onclick=async()=>{button.disabled=true;try{await api(`/viewings/${button.dataset.bookSlot}/book`,{method:'POST',body:{}});notify('Viewing booked.','success');listing(id)}catch(e){button.disabled=false;notify(e.message,'error')}});
  if($('#m')){$('#m').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{const r=await api(`/listings/${id}/inquiries`,{method:'POST',body:{body:e.target.body.value}});location.hash='#/thread/'+r.id}catch(x){$('#e').textContent=x.message;button.disabled=false}};
    $('#fav').onclick=async()=>{const button=$('#fav'),wasSaved=l.saved;button.disabled=true;try{await api('/favorites/'+id,{method:wasSaved?'DELETE':'POST'});notify(wasSaved?'Removed from saved homes.':'Saved to your homes.','success');listing(id)}catch(error){button.disabled=false;notify(error.message,'error')}}}}

function login(){
  let reg=false;const draw=()=>{app.innerHTML=`<div class=panel><h2>${reg?'Create your account':'Welcome back'}</h2><form id=a class=form style="margin-top:14px">
  ${reg?`<input name=name placeholder="Full name" required><input name=phone placeholder="Phone number"><select name=role><option value=tenant>I’m looking to rent<option value=landlord>I’m a landlord</select>`:''}
  <input name=email type=email placeholder=Email autocomplete=email required><div class=password-field><input id=auth-password name=password type=password placeholder="Password (8+ characters)" autocomplete=${reg?'new-password':'current-password'} required><button type=button class=password-toggle aria-label="Show password" aria-pressed=false>Show</button></div>
  ${reg?'':'<a href="#/forgot-password">Forgot your password?</a>'}<button>${reg?'Create account':'Log in'}</button><button type=button class=ghost id=t>${reg?'I already have an account':'Create an account'}</button><div id=e class=err></div></form></div>`;
  $('#t').onclick=()=>{reg=!reg;draw()};
  $('.password-toggle').onclick=e=>{const button=e.currentTarget,input=$('#auth-password'),show=input.type==='password';input.type=show?'text':'password';button.textContent=show?'Hide':'Show';button.setAttribute('aria-label',`${show?'Hide':'Show'} password`);button.setAttribute('aria-pressed',String(show))};
  $('#a').onsubmit=async e=>{e.preventDefault();const submit=e.target.querySelector('button[type=submit],button:not([type])');submit.disabled=true;submit.textContent=reg?'Creating account...':'Signing in...';try{const r=await api('/auth/'+(reg?'register':'login'),{method:'POST',body:Object.fromEntries(new FormData(e.target))});
    sessionStorage.t=r.token;sessionStorage.u=JSON.stringify(r.user);localStorage.removeItem('t');localStorage.removeItem('u');user=r.user;location.hash='#/'}catch(x){$('#e').textContent=x.message;submit.disabled=false;submit.textContent=reg?'Create account':'Log in'}}};draw()}

function forgotPasswordPage(){
  app.innerHTML='<section class=panel><h1>Reset your password</h1><p class=mut>Enter your account email. If it matches, we will send a single-use reset link.</p><form id=forgot-form class=form><label>Email<input name=email type=email autocomplete=email required></label><button>Send reset link</button><div id=forgot-error class=err role=alert></div><div id=forgot-result role=status></div></form></section>';
  $('#forgot-form').onsubmit=async event=>{event.preventDefault();const button=event.target.querySelector('button');button.disabled=true;try{const result=await api('/auth/forgot-password',{method:'POST',body:{email:event.target.email.value}});$('#forgot-result').textContent=result.message}catch(error){$('#forgot-error').textContent=error.message;button.disabled=false}};
}
function resetPasswordPage(){
  const token=new URLSearchParams(location.hash.split('?')[1]||'').get('token')||'';
  app.innerHTML='<section class=panel><h1>Choose a new password</h1><form id=reset-form class=form><label>New password<input name=password type=password minlength=8 autocomplete=new-password required></label><button>Update password</button><div id=reset-error class=err role=alert></div></form></section>';
  $('#reset-form').onsubmit=async event=>{event.preventDefault();const button=event.target.querySelector('button');button.disabled=true;try{await api('/auth/reset-password',{method:'POST',body:{token,password:event.target.password.value}});notify('Password updated. Sign in with your new password.','success');location.hash='#/login'}catch(error){$('#reset-error').textContent=error.message;button.disabled=false}};
}
function legalPage(kind){
  const terms=kind==='terms';
  app.innerHTML=terms?`<article class="legal-page"><span class=eyebrow>CRIB · Terms</span><h1>Terms of Service</h1><p class=tag>Placeholder draft — requires review by a qualified lawyer before publication.</p><h2>Using CRIB</h2><p>CRIB helps tenants and landlords discover listings, communicate, arrange viewings, and manage information about a potential tenancy. Users must provide accurate information and use the service lawfully.</p><h2>Listings and agreements</h2><p>Landlords are responsible for the accuracy of their listings and their authority to offer a property. CRIB is a platform and does not itself act as an estate agent, verify legal ownership, or guarantee a transaction. Users should independently inspect a property and review any agreement before paying or signing.</p><h2>Safety and account use</h2><p>Do not send money before independently verifying the property and arranging a viewing. Keep account credentials private and report suspicious content through the app.</p><h2>Service availability</h2><p>Features may change as CRIB is maintained. These draft terms do not replace advice about local housing or consumer laws.</p></article>`:`<article class="legal-page"><span class=eyebrow>CRIB · Privacy</span><h1>Privacy Policy</h1><p class=tag>Placeholder draft — requires review by a qualified lawyer before publication.</p><h2>Information used by CRIB</h2><p>CRIB stores account details, listing information, saved homes, messages, viewing bookings, and any profile or verification details users submit. Uploaded ownership documents are stored privately for review.</p><h2>How information is used</h2><p>Information supports account access, landlord and tenant communication, listing discovery, safety review, and requested platform features. CRIB does not ask users to publish identity or ownership documents publicly.</p><h2>Sharing and retention</h2><p>Information is shared with the other party when needed to support a conversation or viewing. Admin reviewers may access submitted reports and verification documents. Data retention, deletion, legal bases, and contact details must be completed before launch.</p><h2>Your choices</h2><p>Users should be able to request access, correction, or deletion of personal information, subject to applicable laws and records needed to operate the service.</p></article>`;
}

async function profile(id){
  if(!id&&!user)return location.hash='#/login';
  const account=id?await api(`/users/${encodeURIComponent(id)}/profile`):await api('/me');
  let documents=[];
  if(!id){user={...user,...account};sessionStorage.u=JSON.stringify(user);nav();documents=await api('/me/verification')}
  const role=roleName(account.role),joined=account.created_at?new Date(account.created_at.replace(' ','T')+'Z').toLocaleDateString([],{month:'long',year:'numeric'}):'Unknown';
  const starText=rating=>Array.from({length:5},(_,i)=>i<Math.round(rating)?'&#9733;':'&#9734;').join('');
  const reviews=(account.reviews||[]).map(r=>`<article class=review-card><div class=review-card-head><strong>CRIB ${r.reviewer_role==='landlord'?'landlord':'tenant'}</strong><time>${esc(new Date((r.updated_at||r.created_at).replace(' ','T')+'Z').toLocaleDateString([],{month:'short',year:'numeric'}))}</time></div><div class=stars-display role=img aria-label="${esc(r.rating)} out of 5 stars">${starText(r.rating)}</div><p>${esc(r.comment||'Left a tenancy review.')}</p></article>`).join('');
  let reviewAction='';
  if(account.can_review){const current=account.own_review?.rating||5;reviewAction=`<form id=review-form class=review-form><h2>${account.own_review?'Update your review':'Leave a review'}</h2><p>Reviews unlock after a landlord confirms the tenancy.</p><label for=review-rating>Rating</label><select id=review-rating name=rating required>${[5,4,3,2,1].map(n=>`<option value="${n}" ${current===n?'selected':''}>${n} ${n===1?'star':'stars'}</option>`).join('')}</select><label for=review-comment>Review (optional)</label><textarea id=review-comment name=comment maxlength=1200 placeholder="Share your experience...">${esc(account.own_review?.comment||'')}</textarea><div id=review-error class=err role=alert></div><button>${account.own_review?'Save changes':'Post review'}</button></form>`}
  else if(id)reviewAction=`<div class=review-gate>${!user?'<a class=landlord-link href="#/login">Log in</a> to review after a confirmed tenancy.':user.role===account.role?'You cannot review your own account.':'Reviews are available to the other party after the landlord confirms the tenancy.'}</div>`;
  if(id){
    const isLandlord=account.role==='landlord';
    app.innerHTML=`<section class=profile-page><header class=profile-heading><span class=eyebrow>${isLandlord?'Landlord profile':'Tenant profile'}</span><h1>${isLandlord?'Meet the landlord':'CRIB tenant'}</h1></header><article class=profile-card><div class=profile-cover></div><div class=landlord-profile-top><div class=profile-avatar>${esc(initials(account.name))}</div><div class=profile-intro><span class=profile-role>${role}</span><h2>${esc(account.name)}</h2><p>${isLandlord?(account.verified?'Documents reviewed':'CRIB landlord'):(account.tenant_verified?'Documents reviewed':'CRIB tenant')} | Member since ${esc(joined)}</p></div></div></article>${!isLandlord&&account.screening_access?`<section class=feature-panel><h2>Tenant screening details</h2><div class=detail-facts><div class=detail-fact><small>Employment / occupation</small><strong>${esc(account.employment||'Not provided')}</strong></div><div class=detail-fact><small>References</small><strong>${esc(account.references_text||'Not provided')}</strong></div></div></section>`:''}<div class=landlord-content><section><h2>${isLandlord?'Tenant reviews':'Landlord reviews'} (${esc(account.rating_count||0)})</h2><div class=review-list>${reviews||`<div class=landlord-empty>No ${isLandlord?'tenant':'landlord'} reviews yet.</div>`}</div></section><aside><div class=review-form style="margin-bottom:14px"><h2>${isLandlord?'Tenant reliability':'Tenant references'}</h2><div class=landlord-score><span class=stars-display role=img aria-label="${esc(account.rating||0)} out of 5 stars">${starText(account.rating||0)}</span><strong>${Number(account.rating||0).toFixed(1)}</strong><span>(${esc(account.rating_count||0)} ${account.rating_count===1?'review':'reviews'})</span></div><p>Reviews come from confirmed CRIB tenancies. Reviewer names stay private.</p></div>${reviewAction}</aside></div></section>`;
    if($('#review-form'))$('#review-form').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{await api(`/users/${encodeURIComponent(account.id)}/reviews`,{method:'POST',body:{rating:e.target.rating.value,comment:e.target.comment.value}});await profile(account.id)}catch(x){$('#review-error').textContent=x.message;button.disabled=false}};
    return;
  }
  const docsUI=documents.map(d=>`<div class=feature-item><span><strong>${esc(d.doc_type.replaceAll('_',' '))}</strong><small>Submitted ${esc(d.submitted_at)}</small></span><span class="verification-status ${esc(d.status)}">${esc(d.status)}</span></div>`).join('');
  const docOptions=account.role==='landlord'?'<option value=utility_bill>Utility bill</option><option value=title_document>Title or ownership document</option><option value=identity>Government ID</option>':'<option value=identity>Government ID</option><option value=employment>Employment proof</option><option value=reference>Reference letter</option>';
  const verification=`<section class=feature-panel><h2>${account.role==='landlord'?'Landlord ownership verification':'Tenant verification'}</h2><p>${account[account.role==='landlord'?'verified':'tenant_verified']?(account.role==='landlord'?'CRIB reviewed your submitted documents; this does not independently guarantee property ownership.':'Your submitted documents have been reviewed by CRIB.'):'Upload a document for admin review. Files are private and only admins can access them.'}</p><form id=proof-form class=form><select name=doc_type>${docOptions}</select><input name=document type=file accept="image/jpeg,image/png,image/webp,application/pdf" required><button>Submit for verification</button><div id=proof-error class=err role=alert></div></form><div class=slot-list>${docsUI||'<p class=mut>No documents submitted yet.</p>'}</div></section>`;
  const tenantFields=account.role==='tenant'?`<form id=tenant-profile-form class=feature-panel><h2>Private tenant profile</h2><p>Only share details you want landlords to consider. These are never shown on your public profile.</p><label>Employment / occupation<input name=employment maxlength=300 value="${esc(account.employment||'')}"></label><label>References<textarea name=references_text maxlength=1200>${esc(account.references_text||'')}</textarea></label><button>Save tenant profile</button><div id=tenant-profile-error class=err role=alert></div></form>`:'';
  app.innerHTML=`<section class=profile-page><header class=profile-heading><span class=eyebrow>Your CRIB account</span><h1>Profile</h1></header><article class=profile-card><div class=profile-cover></div><div class=profile-main><div class=profile-avatar>${esc(initials(account.name))}</div><div class=profile-intro><span class=profile-role>${role}</span><h2>${esc(account.name)}</h2><p>${account.role==='landlord'?'Property owner account':'Home seeker account'}</p></div></div><div class=profile-details><div class=profile-detail><small>Full name</small><strong>${esc(account.name)}</strong></div><div class=profile-detail><small>Account type</small><strong>${role}</strong></div><div class=profile-detail><small>Email address</small><strong>${esc(account.email||'Not provided')}</strong></div><div class=profile-detail><small>Phone number</small><strong>${esc(account.phone||'Not provided')}</strong></div><div class=profile-detail><small>Member since</small><strong>${esc(joined)}</strong></div></div></article>${tenantFields}${verification}</section>`;
  if($('#proof-form'))$('#proof-form').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{await api('/me/verification',{method:'POST',body:new FormData(e.target)});await profile()}catch(x){$('#proof-error').textContent=x.message;button.disabled=false}};
  if($('#tenant-profile-form'))$('#tenant-profile-form').onsubmit=async e=>{e.preventDefault();try{await api('/me/tenant-profile',{method:'POST',body:Object.fromEntries(new FormData(e.target))});await profile()}catch(x){$('#tenant-profile-error').textContent=x.message}};
}

async function dash(){
  if(!user)return location.hash='#/login';
  const [inq,tenancies]=await Promise.all([api('/inquiries'),api('/my/tenancies')]);
  const rentRows=await Promise.all(tenancies.map(t=>api(`/tenancies/${t.id}/rent`)));
  const upcoming=tenancies.flatMap((t,i)=>rentRows[i].filter(r=>r.status==='due'||r.status==='late').map(r=>({title:t.title,...r})));
  const reminders=`<section class=feature-panel><h2>Rent reminders</h2><div class=slot-list>${upcoming.map(r=>`<div class=feature-item><span><strong>${esc(r.title)} | ${esc(r.due_date)}</strong><small>${esc(r.status)} payment</small></span><b>${money(r.amount)}</b></div>`).join('')||'<p class=mut>No unpaid rent records.</p>'}</div><a href="#/tenancies">Open rent ledger</a></section>`;
  let own='',extras='';
  if(user.role==='landlord'){
    const [ls,metrics]=await Promise.all([api('/my/listings'),api('/my/landlord-metrics')]);
    own=`<section class=feature-panel><h2>Agent fees avoided</h2><div class=landlord-score><strong>${money(metrics.estimated_agent_fees_avoided)}</strong><span>illustrative estimate across confirmed tenancies (${Math.round(metrics.agent_fee_rate*100)}% reference rate)</span></div><p>${config.listingFee?`Listing fee: ${money(config.listingFee)}.`:'CRIB listings are free.'} Configure fee settings in the server environment.</p></section><h2>My listings</h2><div class=tenancy-list>${ls.map(l=>`<article class=feature-item style="display:block"><div class=row><span><a href="#/listing/${l.id}"><b>${esc(l.title)}</b></a> <span class=mut>${money(l.price)} yearly</span> <span class=tag>${esc(l.status)}</span></span><span class=row><a class="ghost btn" href="#/edit/${l.id}">Edit</a><button class=ghost data-s="${l.id}:${l.status==='rented'?'available':'rented'}">Mark ${l.status==='rented'?'available':'rented'}</button><button class=danger data-d="${l.id}">Delete</button></span></div><form class=row data-slot-form="${l.id}" style="margin-top:12px"><input name=starts_at type=datetime-local required aria-label="Viewing start"><input name=ends_at type=datetime-local required aria-label="Viewing end"><button>Publish viewing time</button></form></article>`).join('')||'<p class=mut>No listings yet. <a href="#/new">List your first property</a>.</p>'}</div>`;
    const viewingRows=await api('/my/viewings');extras=`<section class=feature-panel><h2>Viewing bookings</h2><div class=slot-list>${viewingRows.map(v=>`<div class=slot-item><span><strong>${esc(v.title)} | ${esc(new Date(v.starts_at).toLocaleString())}</strong><small>${v.tenant?`Booked by ${esc(v.tenant)}`:'Open time'}</small></span>${v.booking_status==='booked'?'<span class=tag v>Booked</span>':''}</div>`).join('')||'<p class=mut>No viewing times yet.</p>'}</div></section>`;
  }else{
    const [fv,saved,alerts]=await Promise.all([api('/favorites'),api('/saved-searches'),api('/saved-searches/alerts')]);
    fv.forEach(listing=>savedListingIds.add(Number(listing.id)));
    own=`<h2>Saved listings</h2><div class=grid>${fv.map(card).join('')||'<p class=mut>Nothing saved yet.</p>'}</div>`;
    extras=`<section class=feature-panel><h2>Saved searches and alerts</h2><div class=saved-search-list>${saved.map(s=>`<div class=feature-item><span><strong>${esc(s.name)}</strong><small>${esc(Object.entries(s.filters).map(([k,v])=>`${k}: ${v}`).join(' | '))}</small></span><button class=danger data-search-delete="${s.id}">Remove</button></div>`).join('')||'<p class=mut>No saved searches yet. Save one from the home search.</p>'}</div>${alerts.map(a=>`<h3>New homes for ${esc(a.search)}</h3><div class=grid>${a.listings.map(card).join('')}</div>`).join('')||'<p class=mut>No new matching homes since your last visit.</p>'}</section><p><a class=btn href="#/roommates">Find or post a flatmate request</a></p>`;
  }
  const tenancyLink=tenancies.length?`<a class=btn href="#/tenancies">My tenancies and rent records (${tenancies.length})</a>`:`<a class=btn href="#/tenancies">Tenancy tools</a>`;
  app.innerHTML=`<div class=row>${tenancyLink}<a class=btn href="#/profile">My profile</a></div>${own}${extras}${reminders}<h2 style="margin-top:30px">Conversations</h2><div class="panel list">${inq.map(i=>`<div><a href="#/inbox/${i.id}"><b>${esc(i.title)}</b><br><span class=mut>${esc(user.role==='landlord'?i.tenant:i.landlord)}: ${esc(i.last)}</span></a></div>`).join('')||'<p class=mut>No conversations yet. Start one from a property listing.</p>'}</div>`;
  bindCardFavorites(app);
  app.querySelectorAll('[data-s]').forEach(b=>b.onclick=async()=>{const[id,status]=b.dataset.s.split(':');await api(`/listings/${id}/status`,{method:'PATCH',body:{status}});dash()});
  app.querySelectorAll('[data-d]').forEach(b=>b.onclick=async()=>{if(await askConfirm('Delete this listing? This action cannot be undone.','Delete listing')){try{await api('/listings/'+b.dataset.d,{method:'DELETE'});notify('Listing deleted.','success');dash()}catch(error){notify(error.message,'error')}}});
  app.querySelectorAll('[data-slot-form]').forEach(form=>form.onsubmit=async e=>{e.preventDefault();const button=form.querySelector('button');button.disabled=true;try{await api(`/listings/${form.dataset.slotForm}/viewings`,{method:'POST',body:Object.fromEntries(new FormData(form))});notify('Viewing time published.','success');dash()}catch(x){notify(x.message,'error');button.disabled=false}});
  app.querySelectorAll('[data-search-delete]').forEach(b=>b.onclick=async()=>{await api(`/saved-searches/${b.dataset.searchDelete}`,{method:'DELETE'});dash()});
}

async function tenancies(selectedId){
  if(!user)return location.hash='#/login';
  const [items,viewings]=await Promise.all([api('/my/tenancies'),api('/my/viewings')]);
  const selected=items.find(t=>String(t.id)===String(selectedId));
  const ledgers=await Promise.all(items.map(t=>api(`/tenancies/${t.id}/rent`)));
  const cards=items.map((t,index)=>{
    const peer=user.role==='landlord'?t.tenant:t.landlord;
    const rows=ledgers[index].map(r=>`<div class=feature-item><span><strong>${esc(r.due_date)} | ${money(r.amount)}</strong><small>${esc(r.status)}${r.paid_at?` | paid ${esc(r.paid_at)}`:''}${r.receipt_ref?` | receipt ${esc(r.receipt_ref)}`:''}</small></span><span class=row>${user.role==='landlord'&&r.status!=='paid'?`<button data-rent-paid="${r.id}">Record payment</button>`:''}${r.status==='paid'?`<button class=ghost data-receipt="${t.id}:${r.id}">Print receipt</button>`:''}</span></div>`).join('');
    return `<article class=feature-panel id="tenancy-${t.id}"><div class=results-head><div><span class=eyebrow>${esc(t.status)} tenancy</span><h2>${esc(t.title)}</h2></div><span class=tag>${esc(peer)}</span></div><p>${esc(t.city)} ${esc(t.area)} | Starts ${esc(t.start_date)} | ${esc(t.duration_months)} months | ${money(t.monthly_rent)} per month</p><div class=listing-actions><button data-agreement="${t.id}">Print / save agreement as PDF</button><a href="#/profile/${user.role==='landlord'?t.tenant_id:t.landlord_id}">View ${user.role==='landlord'?'tenant':'landlord'} profile</a></div><h3>Rent ledger</h3><div class=slot-list>${rows||'<p class=mut>No rent entries recorded.</p>'}</div>${user.role==='landlord'?`<form class=row data-rent-form="${t.id}" style="margin-top:14px"><input name=due_date type=date required><input name=amount type=number min=1 placeholder="Amount" required><input name=note placeholder="Note"><button>Add rent due</button></form>`:''}</article>`;
  }).join('');
  const viewingHtml=`<section class=feature-panel><h2>Viewing schedule</h2><div class=slot-list>${viewings.map(v=>`<div class=slot-item><span><strong>${esc(v.title)} | ${esc(new Date(v.starts_at).toLocaleString())}</strong><small>${user.role==='landlord'?`Tenant: ${esc(v.tenant||'Open slot')}`:`Landlord: ${esc(v.landlord)}`}</small></span>${v.booking_status==='booked'?'<span class="tag v">Booked</span>':''}</div>`).join('')||'<p class=mut>No viewings scheduled yet.</p>'}</div></section>`;
  app.innerHTML=`<header class=profile-heading><span class=eyebrow>Renting without the runaround</span><h1>Tenancies and payments</h1></header>${viewingHtml}${cards||'<div class=feature-panel><p>No confirmed tenancies yet. Confirm tenancy from a conversation after both parties agree to rent.</p></div>'}`;
  app.querySelectorAll('[data-rent-paid]').forEach(b=>b.onclick=async()=>{b.disabled=true;await api(`/rent/${b.dataset.rentPaid}/paid`,{method:'PATCH',body:{}});tenancies(selectedId)});
  app.querySelectorAll('[data-receipt]').forEach(b=>b.onclick=()=>{const[tenancyId,recordId]=b.dataset.receipt.split(':'),t=items.find(x=>x.id===Number(tenancyId)),r=ledgers.find((_,i)=>items[i].id===Number(tenancyId)).find(x=>x.id===Number(recordId)),w=window.open('about:blank','_blank');if(!w)return;w.document.write(`<!doctype html><html><head><title>CRIB rent receipt</title><style>body{font:16px/1.5 Arial;max-width:620px;margin:60px auto;padding:24px;color:#172B22}h1{color:#14543B}p{padding:10px;border-bottom:1px solid #ddd}</style></head><body><h1>CRIB Rent Receipt</h1><p>Receipt reference: ${esc(r.receipt_ref)}</p><p>Property: ${esc(t.title)}, ${esc(t.city)}</p><p>Landlord: ${esc(t.landlord)} | Tenant: ${esc(t.tenant)}</p><p>Amount recorded: ${esc(money(r.amount))}</p><p>Payment date: ${esc(r.paid_at)}</p><button id="print-receipt">Print receipt</button></body></html>`);w.document.close();w.document.getElementById('print-receipt').addEventListener('click',()=>w.print());setTimeout(()=>w.print(),250)});
  app.querySelectorAll('[data-rent-form]').forEach(form=>form.onsubmit=async e=>{e.preventDefault();await api(`/tenancies/${form.dataset.rentForm}/rent`,{method:'POST',body:Object.fromEntries(new FormData(form))});tenancies(selectedId)});
  app.querySelectorAll('[data-agreement]').forEach(b=>b.onclick=()=>{
    const t=items.find(x=>String(x.id)===b.dataset.agreement),printWindow=window.open('about:blank','_blank');if(!printWindow)return;
    printWindow.document.write(`<!doctype html><html><head><title>CRIB tenancy agreement</title><style>body{font:16px/1.6 Georgia,serif;max-width:760px;margin:40px auto;padding:20px;color:#111}h1,h2{text-align:center}h2{font-size:18px;margin-top:28px}button{padding:12px 20px;margin:20px 0}@media print{button{display:none}}</style></head><body><button id="print-agreement">Print / Save as PDF</button><h1>Residential Tenancy Agreement</h1><p>This agreement records the tenancy arranged directly through CRIB.</p><h2>Parties</h2><p>Landlord: ${esc(t.landlord)}</p><p>Tenant: ${esc(t.tenant)}</p><p>Property: ${esc(t.title)}, ${esc(t.area)}, ${esc(t.city)}</p><h2>Term and rent</h2><p>Start date: ${esc(t.start_date)}. Duration: ${esc(t.duration_months)} months. Monthly rent: ${esc(money(t.monthly_rent))}.</p><h2>Agreed rules</h2><p>${esc(t.rules||'No additional rules entered.')}</p><h2>Signatures</h2><p>Landlord: __________________________ Date: __________</p><p>Tenant: ____________________________ Date: __________</p></body></html>`);printWindow.document.close();printWindow.document.getElementById('print-agreement').addEventListener('click',()=>printWindow.print());setTimeout(()=>printWindow.print(),300);
  });
}

async function roommates(){
  const [posts,listingResult]=await Promise.all([api('/roommates'),user?.role==='tenant'?api('/listings'):Promise.resolve({listings:[]})]);
  const listings=normalizeListingPage(listingResult).listings;
  const form=user?.role==='tenant'?`<form id=roommate-post class=feature-panel><h2>Post a flatmate request</h2><div class=advanced-filter-grid><input name=city placeholder="City" required><input name=budget type=number min=0 placeholder="Your share of rent"><input name=bedrooms type=number min=1 value=1 placeholder="Bedrooms"></div><select name=listing_id><option value="">I still need to find a listing</option>${listings.map(l=>`<option value="${l.id}">${esc(l.title)} | ${esc(l.city)} | ${money(l.price)} / year</option>`).join('')}</select><textarea name=intro rows=3 maxlength=1000 placeholder="Tell potential flatmates what you're looking for" required></textarea><button>Post request</button><div id=roommate-error class=err></div></form>`:'<p class=mut><a href="#/login">Log in as a tenant</a> to post a flatmate request or contact a tenant.';
  app.innerHTML=`<header class=profile-heading><span class=eyebrow>Share rent directly</span><h1>Find a flatmate</h1><p>Browse tenant requests, share a home listing, and message each other directly.</p></header>${form}<div class=roommate-list>${posts.map(p=>`<article class=feature-panel><div class=results-head><div><h2>${esc(p.city)} | ${esc(p.bedrooms)} bedroom${p.bedrooms===1?'':'s'}</h2><span class=mut>Posted by ${esc(p.tenant_name)}</span></div><span class=tag>${p.budget?`${money(p.budget)} share`: 'Budget open'}</span></div><p>${esc(p.intro)}</p>${p.listing_id?`<p><a href="#/listing/${p.listing_id}">${esc(p.listing_title||'See shared listing')}</a></p>`:''}${user?.role==='tenant'&&p.tenant_id!==user.id?`<button data-room-open="${p.id}">Message ${esc(p.tenant_name)}</button>`:''}${user?.id===p.tenant_id?`<button class=ghost data-room-open="${p.id}">View responses</button><button class=danger data-room-close="${p.id}">Close request</button>`:''}<div id="room-thread-${p.id}"></div></article>`).join('')||'<div class=landlord-empty>No flatmate requests yet. Start the first one.</div>'}</div>`;
  if($('#roommate-post'))$('#roommate-post').onsubmit=async e=>{e.preventDefault();try{const data=Object.fromEntries(new FormData(e.target));if(!data.listing_id)delete data.listing_id;await api('/roommates',{method:'POST',body:data});roommates()}catch(x){$('#roommate-error').textContent=x.message}};
  app.querySelectorAll('[data-room-open]').forEach(button=>button.onclick=async()=>{
    const postId=button.dataset.roomOpen,container=$(`#room-thread-${postId}`),data=await api(`/roommates/${postId}/messages`),mine=data.post.tenant_id===user.id;
    const contacts=[...new Map(data.messages.filter(m=>m.sender_id!==user.id).map(m=>[m.sender_id,m.sender])).entries()];
    container.innerHTML=`<section class=feature-panel><h3>Flatmate messages</h3><div class=slot-list>${data.messages.map(m=>`<div class=feature-item><span><strong>${esc(m.sender)}</strong><small>${esc(m.body)}</small></span></div>`).join('')||'<p class=mut>No messages yet.</p>'}</div><form class=row data-room-reply="${postId}">${mine?`<select name=recipient_id required>${contacts.map(([id,name])=>`<option value="${id}">${esc(name)}</option>`).join('')}</select>`:''}<input name=body placeholder="Write a message" required><button>Send</button></form><div class=err></div></section>`;
    const reply=container.querySelector('form');reply.onsubmit=async e=>{e.preventDefault();const data=Object.fromEntries(new FormData(reply));try{await api(`/roommates/${postId}/messages`,{method:'POST',body:data});button.click()}catch(x){container.querySelector('.err').textContent=x.message}};
  });
  app.querySelectorAll('[data-room-close]').forEach(b=>b.onclick=async()=>{await api(`/roommates/${b.dataset.roomClose}/close`,{method:'PATCH',body:{}});roommates()});
}

async function adminPage(){
  if(!user)return location.hash='#/login';
  if(user.role!=='admin'){app.innerHTML='<section class=profile-page><h1>Admin access required</h1><p class=mut>This account does not have admin access.</p><a href="#/">Return home</a></section>';return}
  await renderAdminQueue();
}
async function renderAdminQueue(){
  const request=(path,options={})=>api('/admin'+path,options);
  try{
    const [verification,reports,listingReports]=await Promise.all([request('/landlords?status=pending'),request('/reports'),request('/listing-reports')]);
    app.innerHTML=`<section class=profile-page><header class=profile-heading><span class=eyebrow>CRIB operations</span><h1>Admin review</h1><button class=ghost id=admin-signout>Log out</button></header><section class=feature-panel><h2>Landlord verification queue (${verification.length})</h2><div class=admin-list>${verification.map(v=>`<article class=feature-item style="display:block"><div class=results-head><div><strong>${esc(v.name)} | ${esc(v.doc_type.replaceAll('_',' '))}</strong><small>${esc(v.email)} · ${esc(v.submitted_at)}</small></div><button data-doc="${v.user_id}">View private document</button></div><input data-note="${v.user_id}" placeholder="Optional reviewer note"><div class=row style="margin-top:9px"><button data-verify="${v.user_id}:approve">Approve</button><button class=danger data-verify="${v.user_id}:reject">Reject</button></div></article>`).join('')||'<p class=mut>No pending landlord verification documents.</p>'}</div></section><section class=feature-panel><h2>Message reports (${reports.length})</h2><div class=admin-list>${reports.map(r=>`<article class=feature-item style="display:block"><p><b>${esc(r.reporter)}</b> reported: ${esc(r.reason)}</p><blockquote>${esc(r.body)}</blockquote>${r.edits?.length?`<details class=report-history><summary>Earlier versions (${r.edits.length})</summary><ol>${r.edits.map(e=>`<li>${esc(e.body)}</li>`).join('')}</ol></details>`:''}<div class=row><button data-report-status="${r.id}:reviewed">Mark reviewed</button><button class=ghost data-report-status="${r.id}:dismissed">Dismiss</button><a href="#/inbox/${r.inquiry_id}">Open conversation</a></div></article>`).join('')||'<p class=mut>No open message reports.</p>'}</div></section><section class=feature-panel><h2>Listing reports (${listingReports.length})</h2><div class=admin-list>${listingReports.map(r=>`<article class=feature-item><strong>${esc(r.title)}</strong><p>${esc(r.reason)}</p>${r.details?`<p>${esc(r.details)}</p>`:''}<small>Reported by ${esc(r.reporter)}</small><div class=row><button data-listing-report="${r.id}:reviewed">Mark reviewed</button><button class=ghost data-listing-report="${r.id}:dismissed">Dismiss</button></div></article>`).join('')||'<p class=mut>No open listing reports.</p>'}</div></section></section>`;
    $('#admin-signout').onclick=async()=>{await api('/auth/logout',{method:'POST',body:{}});sessionStorage.removeItem('t');sessionStorage.removeItem('u');user=null;nav();location.hash='#/'};
    app.querySelectorAll('[data-doc]').forEach(b=>b.onclick=async()=>{const tab=window.open('about:blank','_blank');try{const data=await request(`/landlords/${b.dataset.doc}/document`);if(tab)tab.location=data.url;else location.href=data.url}catch(e){tab?.close();notify(e.message,'error')}});
    app.querySelectorAll('[data-verify]').forEach(b=>b.onclick=async()=>{const[id,decision]=b.dataset.verify.split(':');b.disabled=true;try{await request(`/users/${id}/verify`,{method:'PATCH',body:{decision,reason:app.querySelector(`[data-note="${id}"]`).value}});notify(`Verification ${decision === 'approve' ? 'approved' : 'rejected'}.`,'success');renderAdminQueue()}catch(e){b.disabled=false;notify(e.message,'error')}});
    app.querySelectorAll('[data-report-status]').forEach(b=>b.onclick=async()=>{const[id,status]=b.dataset.reportStatus.split(':');await request(`/reports/${id}`,{method:'PATCH',body:{status}});renderAdminQueue()});
    app.querySelectorAll('[data-listing-report]').forEach(b=>b.onclick=async()=>{const[id,status]=b.dataset.listingReport.split(':');await request(`/listing-reports/${id}`,{method:'PATCH',body:{status}});renderAdminQueue()});
  }catch(e){app.innerHTML=`<section class=profile-page><p class=err>${esc(e.message)}</p><a href="#/admin">Try again</a></section>`}
}

async function compressListingPhotos(form){
  const data=new FormData(form),files=data.getAll('images').filter(file=>file instanceof File&&file.size);
  data.delete('images');
  for(const file of files){
    try{
      if(file.size<450000||!window.createImageBitmap){data.append('images',file,file.name);continue}
      const bitmap=await createImageBitmap(file),scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
      canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close?.();
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',.78));
      data.append('images',blob&&blob.size<file.size?new File([blob],file.name.replace(/\.[^.]+$/,'.webp'),{type:'image/webp'}):file);
    }catch{data.append('images',file,file.name)}
  }
  return data;
}

async function newL(listingId){
  if(!user||user.role!=='landlord')return location.hash='#/login';
  const existing=listingId?await api('/listings/'+listingId):null;
  if(existing&&String(existing.landlord_id)!==String(user.id))return location.hash='#/dash';
  const val=(key,fallback='')=>esc(existing&&existing[key]!=null?existing[key]:fallback);
  const detail=key=>esc(existing?.details?.[key]||'');
  const initialRent=existing?Number(existing.price).toLocaleString('en-US'):'';
  let keptImages=[...(existing?.images||[])],keptVideos=[...(existing?.videos||[])];
  app.innerHTML=`<div class=panel><h2>${existing?'Edit listing':'List a property'}</h2><form id=n class=form style="margin-top:14px"><input name=title placeholder="Title, e.g. Spacious 2-bed flat" required value="${val('title')}">
  <select name=type>${['Apartment','House','Room','Studio'].map(option=>`<option${existing?.type===option?' selected':''}>${option}</option>`).join('')}</select><div class=row><input name=city placeholder=City value="${val('city')}"><input name=area placeholder=Area value="${val('area')}"></div>
  <div class=row><input id=rent-display name=price-display type=text inputmode=numeric autocomplete=off placeholder="Yearly rent" aria-label="Yearly rent" required value="${initialRent}"><input id=rent-value name=price type=hidden value="${existing?Number(existing.price):''}"><input name=bedrooms type=number min=0 placeholder=Bedrooms value="${existing?existing.bedrooms:''}"><input name=bathrooms type=number min=0 placeholder=Bathrooms value="${existing?existing.bathrooms:''}"></div>
  <details class=advanced-filters open><summary>Everyday details and map location</summary><div class=advanced-filter-grid><input name=power placeholder="Power supply, e.g. grid hours" value="${detail('power')}"><input name=water placeholder="Water source" value="${detail('water')}"><input name=internet placeholder="Internet options" value="${detail('internet')}"><input name=security placeholder="Security details" value="${detail('security')}"><input name=flooding placeholder="Flooding history" value="${detail('flooding')}"><input name=noise placeholder="Noise level" value="${detail('noise')}"><div class=location-tools><button type=button class=ghost id=use-current-location>Use this device's location</button><span id=location-status class=mut aria-live=polite>Stand at the property to fill its coordinates, or enter them manually. Location access requires permission and HTTPS or localhost.</span></div><input name=latitude type=number step=any placeholder="Latitude for map" value="${existing?.latitude??''}"><input name=longitude type=number step=any placeholder="Longitude for map" value="${existing?.longitude??''}"></div></details>
  <textarea name=description rows=5 placeholder="Describe the property, rules, and what’s included">${esc(existing?.description||'')}</textarea>
  ${existing?'<div id=existing-media class=upload-previews aria-live=polite></div>':''}
  <label>Photos (up to 6; compressed for faster uploads)<br><input name=images type=file accept="image/jpeg,image/png,image/webp" multiple><span class=mut>Choose up to six property photos.</span></label><div id=image-previews class=upload-previews aria-live=polite></div>
  <label>Video walkthrough (one MP4 or WebM, up to 50 MB)<br><input name=videos type=file accept="video/mp4,video/webm"></label>
  <p class=mut>${config.listingFee>0?`Listing fee: ${money(config.listingFee)} per property.`:'Listings are free to publish.'}</p><button>${existing?'Save changes':'Publish listing'}</button><div id=e class=err></div></form></div>`;
  const locationButton=$('#use-current-location'),locationStatus=$('#location-status');
  locationButton.onclick=()=>{
    if(!navigator.geolocation){locationStatus.textContent='Location is not supported by this browser. Enter the coordinates manually.';return}
    locationButton.disabled=true;locationButton.textContent='Finding location...';locationStatus.textContent='Waiting for location permission and GPS?';
    navigator.geolocation.getCurrentPosition(({coords})=>{
      $('#n [name=latitude]').value=coords.latitude.toFixed(6);$('#n [name=longitude]').value=coords.longitude.toFixed(6);
      locationStatus.textContent='Coordinates filled'+(Number.isFinite(coords.accuracy)?' (about '+Math.round(coords.accuracy)+' m accuracy)':'')+'. Review or edit them before publishing.';
      locationButton.disabled=false;locationButton.textContent='Refresh current location';
    },error=>{
      const reason=error.code===1?'Location permission was denied. Allow access or enter coordinates manually.':error.code===2?'Your location is unavailable. Try again or enter coordinates manually.':'Location request timed out. Try again or enter coordinates manually.';
      locationStatus.textContent=reason;locationButton.disabled=false;locationButton.textContent='Try location again';
    },{enableHighAccuracy:true,timeout:15000,maximumAge:0});
  };
  const rentDisplay=$('#rent-display'),rentValue=$('#rent-value');
  rentDisplay.addEventListener('input',()=>{const caret=rentDisplay.selectionStart??rentDisplay.value.length,digitsBefore=(rentDisplay.value.slice(0,caret).match(/\d/g)||[]).length,digits=rentDisplay.value.replace(/\D/g,'');rentValue.value=digits;rentDisplay.value=digits.replace(/\B(?=(\d{3})+(?!\d))/g,',');let nextCaret=0,count=0;while(nextCaret<rentDisplay.value.length&&count<digitsBefore){if(/\d/.test(rentDisplay.value[nextCaret]))count++;nextCaret++}rentDisplay.setSelectionRange(nextCaret,nextCaret)});
  const imageInput=$('#n [name=images]'),preview=$('#image-previews');let selectedImages=[],previewUrls=[];
  const drawPreviews=()=>{previewUrls.forEach(url=>URL.revokeObjectURL(url));previewUrls=[];preview.innerHTML=selectedImages.map((file,index)=>{const url=URL.createObjectURL(file);previewUrls.push(url);return `<figure class=upload-preview><img src="${url}" alt="Preview: ${esc(file.name)}"><figcaption>${esc(file.name)}</figcaption><button type=button class=ghost data-remove-image="${index}" aria-label="Remove ${esc(file.name)}">Remove</button></figure>`}).join('');
    const transfer=new DataTransfer();selectedImages.forEach(file=>transfer.items.add(file));imageInput.files=transfer.files;
    preview.querySelectorAll('[data-remove-image]').forEach(button=>button.onclick=()=>{selectedImages.splice(Number(button.dataset.removeImage),1);drawPreviews()})};
  imageInput.onchange=()=>{selectedImages=[...imageInput.files].slice(0,6);if(imageInput.files.length>6)notify('Choose no more than six images. The first six are selected.','info');drawPreviews()};
  const media=$('#existing-media');
  const drawExisting=()=>{if(!media)return;media.innerHTML=`${keptImages.map((url,index)=>`<figure class=upload-preview><img src="${esc(url)}" alt="Current photo ${index+1}"><figcaption>Current photo</figcaption><button type=button class=ghost data-drop-image="${index}">Remove</button></figure>`).join('')}${keptVideos.map((url,index)=>`<figure class=upload-preview><video src="${esc(url)}" controls preload=metadata aria-label="Current walkthrough"></video><figcaption>Current walkthrough</figcaption><button type=button class=ghost data-drop-video="${index}">Remove</button></figure>`).join('')}`;
    media.querySelectorAll('[data-drop-image]').forEach(button=>button.onclick=()=>{keptImages.splice(Number(button.dataset.dropImage),1);drawExisting()});
    media.querySelectorAll('[data-drop-video]').forEach(button=>button.onclick=()=>{keptVideos.splice(Number(button.dataset.dropVideo),1);drawExisting()});};
  drawExisting();
  $('#n').onsubmit=async e=>{
    e.preventDefault();
    const submit=e.target.querySelector('button'),label=existing?'Save changes':'Publish listing';
    submit.disabled=true;submit.textContent=existing?'Saving...':'Publishing...';
    try{
      const body=await compressListingPhotos(e.target),replacingVideo=body.getAll('videos').some(file=>file.size);
      body.append('keep_images',JSON.stringify(keptImages));
      body.append('keep_videos',JSON.stringify(replacingVideo?[]:keptVideos));
      const result=await api(existing?'/listings/'+existing.id:'/listings',{method:existing?'PATCH':'POST',body});
      location.hash='#/listing/'+(existing?existing.id:result.id);
    }catch(x){$('#e').textContent=x.message;submit.disabled=false;submit.textContent=label}
  }}

const messageDate=value=>{if(!value)return null;const raw=String(value).trim(),naive=raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/),date=new Date(naive?`${naive[1]}T${naive[2]}Z`:raw);return Number.isNaN(date.getTime())?null:date};
const EDIT_WINDOW_MS=10*60*1000;
const canEditMessage=message=>{const sent=messageDate(message.created_at);return !message.reported&&!!sent&&Date.now()-sent.getTime()<EDIT_WINDOW_MS};
const chatMessageHTML=(message,myId)=>{const mine=String(message.sender_id)===String(myId),editItem=mine&&canEditMessage(message)?`<button type=button class=chat-menu-item data-edit="${message.id}">Edit message</button>`:'',menuActions=editItem||(mine?'':`<button type=button class=chat-menu-item data-report="${message.id}">Report message</button>`),moreMenu=menuActions?`<details class=chat-more-actions><summary aria-label="More message actions" title="More actions"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/></svg></summary>${menuActions}</details>`:'',sentAt=messageDate(message.created_at),sender=String(message.sender|| (mine?user?.name:'Other participant')||'Unknown sender').trim(),stamp=sentAt?`<time datetime="${sentAt.toISOString()}">${esc(new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(sentAt))}</time>`:'<time>Time unavailable</time>',quote=message.reply_to_id?`<button type=button class=chat-quoted-message data-jump-message="${message.reply_to_id}"><strong>${esc(message.reply_sender||'Message')}</strong><span>${esc(String(message.reply_body||'Original message unavailable').slice(0,180))}</span></button>`:'';return `<div class="chat-row ${mine?'me':'other'}"><div class="chat-bubble ${mine?'me':'other'}" data-message-id="${message.id}"><small class=chat-meta><strong>${esc(sender)}</strong> · ${stamp}${message.edited_at?' · <span class=chat-edited>edited</span>':''}</small>${quote}<div class=chat-message-body>${esc(message.body)}</div></div><div class=chat-side-actions><button type=button class=chat-reply-icon data-reply-message="${message.id}" aria-label="Reply to ${esc(sender)}" title="Reply"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 8 5 12l5 4M5 12h8a6 6 0 0 1 6 6"/></svg></button>${moreMenu}</div></div>`};
function bindMessageActions(box){
  box.addEventListener('click',async event=>{
    const edit=event.target.closest('[data-edit]');
    if(edit)return startMessageEdit(edit);
    const report=event.target.closest('[data-report]');
    if(!report||!await askConfirm('Report this message for admin review?','Report message'))return;
    try{await api(`/messages/${report.dataset.report}/report`,{method:'POST',body:{reason:'Possible scam or suspicious payment request'}});report.textContent='Reported';report.disabled=true;notify('Message reported for review.','success')}catch(error){notify(error.message,'error')}
  });
}
function startMessageEdit(button){
  const bubble=button.closest('.chat-row')?.querySelector('.chat-bubble'),body=bubble?.querySelector('.chat-message-body');
  if(!body||body.querySelector('.chat-edit-form'))return;
  const original=body.textContent;
  button.closest('details').open=false;
  const form=document.createElement('form');
  form.className='chat-edit-form';
  form.innerHTML='<textarea maxlength=2000 required aria-label="Edit message"></textarea><div class=chat-edit-actions><button type=submit>Save</button><button type=button class=chat-edit-cancel>Cancel</button></div>';
  const textarea=form.querySelector('textarea'),restore=()=>{body.textContent=original};
  textarea.value=original;
  form.querySelector('.chat-edit-cancel').onclick=restore;
  textarea.onkeydown=event=>{if(event.key==='Escape')restore();else if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();form.requestSubmit()}};
  form.onsubmit=async event=>{
    event.preventDefault();
    try{
      const saved=await api('/messages/'+bubble.dataset.messageId,{method:'PATCH',body:{body:textarea.value}});
      body.textContent=saved.body;
      if(saved.body!==original&&!bubble.querySelector('.chat-edited'))bubble.querySelector('.chat-meta')?.insertAdjacentHTML('beforeend',' · <span class=chat-edited>edited</span>');
      notify('Message updated.','success');
    }catch(error){restore();notify(error.message,'error')}
  };
  body.replaceChildren(form);
  textarea.focus();textarea.select();
}

async function inbox(id){
  const renderVersion=++inboxRenderVersion;
  const isCurrentInbox=()=>renderVersion===inboxRenderVersion&&/^#\/(inbox(?:\/(?:list|\d+))?|thread\/\d+)$/.test(location.hash||'');
  if(activeThreadPoll){clearInterval(activeThreadPoll);activeThreadPoll=null}
  if(!user)return location.hash='#/login';
  const conversations=await api('/inquiries');
  if(!isCurrentInbox())return;
  const activeId=id==='list'?null:(id||conversations[0]?.id);
  const active=conversations.find(i=>String(i.id)===String(activeId));
  let chat='',messageIndex=new Map();
  if(active){
    const t=await api(`/inquiries/${active.id}/messages`);
    if(!isCurrentInbox())return;
    const peer=user.role==='landlord'?active.tenant:active.landlord;
    const peerId=user.role==='landlord'?active.tenant_id:active.landlord_id;
    const risky=t.messages.some(m=>/\b(deposit|transfer|send money|pay before|advance fee|reservation fee|account number)\b/i.test(m.body));
    const messages=t.messages.map(m=>chatMessageHTML(m,t.me)).join('');
    messageIndex=new Map(t.messages.map(message=>[String(message.id),message]));
    const confirmTenancy=user.role==='landlord'?`<details class=tenancy-confirm><summary>Confirm tenancy and start the lease</summary><form id=tenancy-form><label>Move-in date<input type=date name=start_date required></label><label>Monthly rent<input name=monthly_rent type=number min=0 value="${Math.round(active.annual_rent/12)}" required></label><label>Lease length in months<input name=duration_months type=number min=1 max=60 value=12 required></label><label>House rules / terms<textarea name=rules rows=2></textarea></label><button>Confirm tenancy</button></form></details>`:'';
    chat=`<header class=chat-head><a class=chat-back href="#/inbox/list">Back to inbox</a><div class=inbox-avatar>${esc((peer||'?').trim().slice(0,1).toUpperCase())}</div><div class=chat-title><strong><a href="#/profile/${peerId}" style="color:inherit;text-decoration:none">${esc(peer)}</a></strong><span>About ${esc(active.title)}</span></div></header>${risky?'<div class=safety-banner><strong>Payment safety:</strong> CRIB will never ask you to pay before viewing. Do not send deposits or fees to secure a viewing; report suspicious messages.</div>':''}<div class=chat-messages id=chat-messages><div class=chat-day>Conversation about this home</div>${messages||'<div class=chat-empty><strong>Say hello</strong><p>Start the conversation with a message about the listing.</p></div>'}</div><div class=chat-footer>${confirmTenancy}<div id=replying-to class=chat-replying-to hidden><span><strong></strong><small></small></span><button type=button id=cancel-reply aria-label="Cancel reply">Cancel</button></div><form id=reply class=chat-compose><input type=hidden name=reply_to_id><textarea name=body rows=1 maxlength=2000 placeholder="Write a message..." aria-label="Write a message" required></textarea><button class=chat-send aria-label="Send message">Send</button></form><div id=chat-error class=err role=alert></div></div>`;
  }else{
    chat=`<div class=chat-empty><div class=chat-empty-icon>*</div><strong>${conversations.length?'Choose a conversation':'Your messages live here'}</strong><p>${conversations.length?'Select a chat to pick up where you left off.':'Contact a landlord from a property listing to start a direct conversation.'}</p></div>`;
  }
  app.innerHTML=`<section class="inbox-shell ${active?'has-thread':''}"><aside class=inbox-side><div class=inbox-side-head><h1>Messages</h1><p>Direct conversations, no middlemen</p></div><div class=inbox-items>${conversations.map(c=>{const peer=user.role==='landlord'?c.tenant:c.landlord;return `<a class="inbox-item ${active&&c.id===active.id?'selected':''}" href="#/inbox/${c.id}"><span class=inbox-avatar>${esc((peer||'?').trim().slice(0,1).toUpperCase())}</span><span class=inbox-copy><strong>${esc(peer)}</strong><span>${esc(c.title)}</span><span class=inbox-preview>${esc(c.last||'No messages yet')}</span></span></a>`}).join('')||'<div class=inbox-empty>No conversations yet.</div>'}</div></aside><section class=inbox-chat>${chat}</section></section>`;
  const messageBox=$('#chat-messages');if(messageBox){messageBox.scrollTop=messageBox.scrollHeight;bindMessageActions(messageBox)}
  if($('#tenancy-form'))$('#tenancy-form').onsubmit=async e=>{e.preventDefault();try{const result=await api(`/inquiries/${active.id}/tenancy`,{method:'POST',body:Object.fromEntries(new FormData(e.target))});location.hash='#/tenancies/'+result.id}catch(x){$('#chat-error').textContent=x.message}};
  if($('#reply')){
    const reply=$('#reply'),textarea=reply.querySelector('textarea'),replyPreview=$('#replying-to'),replyTarget=reply.querySelector('[name=reply_to_id]');
    const clearReply=()=>{replyTarget.value='';replyPreview.hidden=true;replyPreview.querySelector('strong').textContent='';replyPreview.querySelector('small').textContent=''};
    $('#cancel-reply').onclick=clearReply;
    messageBox.addEventListener('click',event=>{
      const replyButton=event.target.closest('[data-reply-message]');
      if(replyButton){const target=messageIndex.get(String(replyButton.dataset.replyMessage));if(!target)return;replyTarget.value=String(target.id);replyPreview.querySelector('strong').textContent=`Replying to ${target.sender||'message'}`;replyPreview.querySelector('small').textContent=String(target.body||'').slice(0,180);replyPreview.hidden=false;textarea.focus();return}
      const quote=event.target.closest('[data-jump-message]');
      if(quote){const target=[...messageBox.querySelectorAll('[data-message-id]')].find(node=>node.dataset.messageId===String(quote.dataset.jumpMessage));target?.scrollIntoView({behavior:'smooth',block:'center'})}
    });
    textarea.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();reply.requestSubmit()}});
    reply.onsubmit=async e=>{e.preventDefault();const submit=e.target.querySelector('button'),payload={body:e.target.body.value};if(replyTarget.value)payload.reply_to_id=Number(replyTarget.value);submit.disabled=true;try{await api(`/inquiries/${active.id}/messages`,{method:'POST',body:payload});await inbox(active.id)}catch(x){$('#chat-error').textContent=x.message;submit.disabled=false}};
    let latestId=[...document.querySelectorAll('#chat-messages [data-message-id]')].reduce((latest,message)=>Math.max(latest,Number(message.dataset.messageId)||0),0),pollInFlight=false;
    const poll=setInterval(async()=>{
      if(document.hidden||pollInFlight)return;
      const hash=location.hash,routeThread=hash==='#/inbox'?conversations[0]?.id:Number(hash.match(/^#\/(?:inbox|thread)\/(\d+)$/)?.[1]);
      if(!isCurrentInbox()||String(routeThread)!==String(active.id)){clearInterval(poll);if(activeThreadPoll===poll)activeThreadPoll=null;return}
      pollInFlight=true;
      try{const fresh=await api(`/inquiries/${active.id}/messages`);if(!isCurrentInbox())return;const newMessages=fresh.messages.filter(message=>Number(message.id)>latestId);if(!newMessages.length)return;
        const box=$('#chat-messages');if(!box)return;const wasNearBottom=box.scrollHeight-box.scrollTop-box.clientHeight<80;box.querySelector('.chat-empty')?.remove();newMessages.forEach(message=>messageIndex.set(String(message.id),message));box.insertAdjacentHTML('beforeend',newMessages.map(message=>chatMessageHTML(message,fresh.me)).join(''));latestId=Math.max(...newMessages.map(message=>Number(message.id)));
        if(newMessages.some(message=>/\b(deposit|transfer|send money|pay before|advance fee|reservation fee|account number)\b/i.test(message.body))&&!$('.safety-banner'))box.insertAdjacentHTML('beforebegin','<div class=safety-banner><strong>Payment safety:</strong> Never send money before viewing and verifying a property.</div>');
        if(wasNearBottom)box.scrollTop=box.scrollHeight;
      }catch{}finally{pollInFlight=false}
    },7000);
    activeThreadPoll=poll;
  }
}

const routes=[[/^#\/listing\/(\d+)$/,listing],[/^#\/login$/,login],[/^#\/forgot-password$/,forgotPasswordPage],[/^#\/reset-password(?:\?.*)?$/,resetPasswordPage],[/^#\/terms$/,()=>legalPage('terms')],[/^#\/privacy$/,()=>legalPage('privacy')],[/^#\/profile(?:\/(\d+))?$/,profile],[/^#\/dash$/,dash],[/^#\/inbox(?:\/(list|\d+))?$/,inbox],[/^#\/tenancies(?:\/(\d+))?$/,tenancies],[/^#\/roommates$/,roommates],[/^#\/admin$/,adminPage],[/^#\/new$/,newL],[/^#\/edit\/(\d+)$/,newL],[/^#\/thread\/(\d+)$/,inbox]];
function showRouteSkeleton(view){
  app.setAttribute('aria-busy','true');
  if(view==='inbox')app.innerHTML='<section class="inbox-shell skeleton-shell"><aside class=inbox-side><div class=inbox-side-head><div class="skeleton skeleton-line"></div></div><div class=inbox-items>'+Array.from({length:5},()=>'<div class="inbox-item"><span class="skeleton inbox-avatar"></span><span class=inbox-copy><span class="skeleton skeleton-line"></span><span class="skeleton skeleton-line short"></span></span></div>').join('')+'</div></aside><section class=inbox-chat><div class=chat-head><div class="skeleton inbox-avatar"></div><div class="skeleton skeleton-line"></div></div><div class=chat-messages>'+Array.from({length:4},()=>'<div class="skeleton chat-skeleton-bubble"></div>').join('')+'</div></section></section>';
  else app.innerHTML='<section class="route-skeleton"><div class="skeleton skeleton-line"></div><div class="skeleton skeleton-heading"></div><div class=skeleton-grid>'+Array.from({length:6},()=>'<div class="card skeleton-card"><div class="skeleton skeleton-image"></div><div class=b><div class="skeleton skeleton-line"></div><div class="skeleton skeleton-line short"></div></div></div>').join('')+'</div></section>';
}
async function route(){
  const render=async()=>{nav();if(activeThreadPoll){clearInterval(activeThreadPoll);activeThreadPoll=null}if(activeGalleryKeyHandler){document.removeEventListener('keydown',activeGalleryKeyHandler);activeGalleryKeyHandler=null}
    const h=location.hash||'#/';let f=home,a;for(const[r,fn]of routes){const m=h.match(r);if(m){f=fn;a=m[1];break}}
    if(f!==inbox)inboxRenderVersion++;
    if([inbox,dash,listing,tenancies,profile,roommates].includes(f))showRouteSkeleton(f===inbox?'inbox':'page');
    try{await f(a);labelUnlabelledControls()}catch(e){app.innerHTML=`<p class=err role=alert>${esc(e.message)}</p>`}finally{app.removeAttribute('aria-busy');app.classList.remove('route-ready');void app.offsetWidth;app.classList.add('route-ready')}
  };
  if(document.startViewTransition&&!matchMedia('(prefers-reduced-motion: reduce)').matches){let resolveRender;const pending=new Promise(resolve=>{resolveRender=resolve});document.startViewTransition(()=>{resolveRender(render())});await pending}else await render();
}
document.addEventListener('click',e=>{document.querySelectorAll('.chat-more-actions[open]').forEach(menu=>{if(!menu.contains(e.target))menu.open=false});if(e.target.closest('#out')){e.preventDefault();api('/auth/logout',{method:'POST',body:{}}).catch(()=>{}).finally(()=>{sessionStorage.removeItem('t');sessionStorage.removeItem('u');user=null;location.hash='#/';route()})}});
addEventListener('hashchange',route);
fetch('/api/config').then(r=>r.json()).then(c=>{cur=c.currency;config={...config,...c}}).finally(route);
if('serviceWorker' in navigator)addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));
