import { filmConfig, filmPhotos } from "./film.js";
import { cropStyle, previewURL, makePreview, readExif } from "./images.js";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY, STORAGE_BUCKET, ADMIN_EMAIL } from "./config.js";
const $=s=>document.querySelector(s);
const validConfig=SUPABASE_URL.startsWith("https://") && SUPABASE_ANON_KEY.length>20;
const supabase=validConfig?createClient(SUPABASE_URL,SUPABASE_ANON_KEY):null;
let currentPhotos=[];
let siteSettings={}, stripDraft=filmConfig(), stripDirty=false, stripSaving=false;
let editingPhoto=null;
const categories=["sports","portraits","nature","events","architecture","other"];
function esc(v=""){return String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function toast(message){const el=$("#toast");el.textContent=message;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),3000);}
function setStatus(message,connected=false){$("#connectionStatus").innerHTML=`<span></span> ${message}`;$("#connectionStatus").classList.toggle("connected",connected);}
function message(id,text){$(id).textContent=text;}
function showDashboard(session){$("#loginPanel").hidden=true;$("#dashboard").hidden=false;setStatus("Connected · Admin",true);setTimeout(loadDashboard,0);}
function showLogin(){ $("#loginPanel").hidden=false;$("#dashboard").hidden=true;setStatus(validConfig?"Connected to Supabase":"Supabase setup required",false);}
async function loadDashboard(){
  await Promise.all([loadPhotos(),loadSettings()]);
}
async function loadPhotos(){
  const {data,error}=await supabase.from("photos").select("*").order("sort_order",{ascending:true}).order("created_at",{ascending:false});
  if(error){toast(error.message);return;}
  currentPhotos=data||[];
  $("#photoCount").textContent=currentPhotos.length;
  $("#featuredCount").textContent=currentPhotos.filter(p=>p.featured).length;
  $("#categoryCount").textContent=new Set(currentPhotos.map(p=>p.category)).size;
  renderAdminPhotos();renderLayout();
}
function renderAdminPhotos(){
  const filter=$("#adminCategoryFilter").value;
  const list=currentPhotos.filter(p=>filter==="all"||p.category===filter);
  const stripIds=new Set(filmPhotos(currentPhotos,filmConfig(siteSettings.film_strip_config)).map(p=>p.id));
  const grid=$("#adminPhotoGrid");
  if(!list.length){grid.innerHTML='<div class="admin-empty">No photographs here yet. Upload your first image above.</div>';return;}
  grid.innerHTML=list.map(p=>`<article class="admin-photo"><img src="${esc(previewURL(p,"gallery"))}" decoding="async" alt="${esc(p.title)}" loading="lazy"><div class="admin-photo-info"><strong>${esc(p.title||"Untitled photograph")}</strong><small>${esc(p.category)} ${p.featured?" · FEATURED":""}</small><div class="usage-labels">${p.published?"Published":"Unpublished"}${stripIds.has(p.id)?" · In film strip":""}${p.image_url===siteSettings.hero_image_url?" · Hero":""}${p.image_url===siteSettings.portrait_image_url?" · Portrait":""}</div><div class="admin-photo-actions"><button data-edit="${p.id}">Edit details</button><button data-publish="${p.id}">${p.published?"Unpublish":"Publish"}</button></div></div></article>`).join("");
  grid.querySelectorAll("[data-edit]").forEach(b=>b.addEventListener("click",()=>openEdit(b.dataset.edit)));
  grid.querySelectorAll("[data-publish]").forEach(b=>b.addEventListener("click",()=>togglePublish(b.dataset.publish)));
}
let uploading=false;
const PRIVATE_BUCKET="portfolio-originals";
function watermark(){return {enabled:$("#watermarkEnabled").checked,opacity:Number($("#watermarkOpacity").value)};}
async function checked(promise){const r=await promise;if(r.error)throw r.error;return r.data;}
async function storeOriginal(blob,path){await checked(supabase.storage.from(PRIVATE_BUCKET).upload(path,blob,{contentType:blob.type,upsert:false}));}
async function replaceReferences(oldURL,newURL){for(const key of ["hero_image_url","portrait_image_url"])if(siteSettings[key]===oldURL){await saveSetting(key,newURL);siteSettings[key]=newURL;}}

async function createPreviews(blob,path){
  const result={}; const paths=[];
  try {for(const [kind,size] of [["strip",800],["gallery",1600],["full",2560]]){
    const preview=await makePreview(blob,size,watermark());const dest=`${path}.preview-${kind}-${crypto.randomUUID()}.webp`;
    const {error}=await supabase.storage.from(STORAGE_BUCKET).upload(dest,preview,{contentType:preview.type,cacheControl:"60"});if(error)throw error;
    paths.push(dest);result[kind]={path:dest,url:supabase.storage.from(STORAGE_BUCKET).getPublicUrl(dest).data.publicUrl};
  }return result;}catch(e){if(paths.length)await supabase.storage.from(STORAGE_BUCKET).remove(paths);throw e;}
}
let cropDraft={}, cropMode="strip";
function showCrop(){const c=cropDraft[cropMode]||{x:50,y:50,zoom:100};for(const k of ["x","y","zoom"]){$("#crop-"+k).value=c[k];$("#crop-"+k+"-value").textContent=c[k]+"%";}const frame=$("#cropPreview");frame.dataset.mode=cropMode;frame.querySelector("img").style.cssText=cropStyle({display_crop:cropDraft},cropMode);}
function initCrop(p){cropDraft=structuredClone(p.display_crop||{});cropMode="strip";$("#cropMode").value=cropMode;$("#cropPreview img").src=previewURL(p,"gallery");showCrop();}
async function optimizeExisting(){
 if(uploading)return;
 if(!confirm("Generate protected copies for every gallery photograph and local hero/portrait? Existing public files are retained until the separate cleanup step."))return;
 uploading=true;const button=$("#optimizeExisting");button.disabled=true;const log=$("#protectionLog");log.textContent="";
 try{
 await saveSetting("watermark_config",JSON.stringify(watermark()));
 for(const p of currentPhotos){
  button.textContent=`Protecting ${p.title}`;
  if(!p.storage_path)throw new Error(`Missing original path: ${p.title}`);
  const originalPath=p.original_path||`originals/${crypto.randomUUID()}`;
  const blob=await checked(supabase.storage.from(p.original_path?PRIVATE_BUCKET:STORAGE_BUCKET).download(p.original_path||p.storage_path));
  if(!p.original_path){await storeOriginal(blob,originalPath);await checked(supabase.from("photos").update({original_path:originalPath}).eq("id",p.id));}
  const previews=await createPreviews(blob,`protected/${crypto.randomUUID()}`);
  await replaceReferences(p.image_url,previews.full.url);
  await checked(supabase.from("photos").update({previews,image_url:previews.full.url,storage_path:previews.full.path}).eq("id",p.id));
  log.textContent+=`Protected: ${p.title}\n`;
 }
 for(const key of ["hero_image_url","portrait_image_url"]){
  const url=siteSettings[key];if(!url)continue;
  const prefix=supabase.storage.from(STORAGE_BUCKET).getPublicUrl("").data.publicUrl;
  if(!url.startsWith(prefix)) {log.textContent+=`External URL not migrated: ${key}\n`;continue;}
  if(currentPhotos.some(p=>p.image_url===url)||url.includes('/protected/'))continue;
  const path=decodeURIComponent(url.slice(prefix.length));
  const blob=await checked(supabase.storage.from(STORAGE_BUCKET).download(path));
  const originalPath=`originals/${crypto.randomUUID()}`;await storeOriginal(blob,originalPath);
  const previews=await createPreviews(blob,`protected/${crypto.randomUUID()}`);
  await saveSetting(key,previews.full.url);log.textContent+=`Protected: ${key} (private copy: ${originalPath})\n`;
 }
 log.textContent+="Finished. Verify public images and private originals before cleanup. Old public files still exist.";
 }catch(e){log.textContent+=`STOPPED: ${e.message}\nDo not clean up old files.`;}
 finally{uploading=false;button.disabled=false;button.textContent="Apply protection / migrate photographs";await loadPhotos();await loadSettings();}
}

async function uploadFiles(fileList,slot="gallery"){
  if(uploading){toast("Please wait for the current upload.");return;}
  const files=Array.from(fileList||[]).filter(f=>f.type.startsWith("image/"));
  if(!files.length)return;
  uploading=true;
  const queue=$("#uploadQueue");queue.innerHTML="";
  for(const file of files){
    const row=document.createElement("div");row.className="queue-item";
    const img=document.createElement("img");img.src=URL.createObjectURL(file);img.onload=()=>URL.revokeObjectURL(img.src);
    const info=document.createElement("div");const title=document.createElement("strong");title.textContent=file.name;const status=document.createElement("small");status.textContent="Preparing upload…";info.append(title,status);
    const progress=document.createElement("progress");progress.max=100;progress.value=10;row.append(img,info,progress);queue.append(row);
    let path, previews;
    try{
      if(file.size>50*1024*1024)throw new Error("Maximum file size is 50 MB");
      const safeName=file.name.toLowerCase().replace(/[^a-z0-9._-]/g,"-").replace(/-+/g,"-");
      path=`${new Date().toISOString().slice(0,10)}/${crypto.randomUUID()}-${safeName}`;
      const originalPath=`originals/${path}`;
      await storeOriginal(file,originalPath);
      previews=await createPreviews(file,`protected/${crypto.randomUUID()}`);
      if(["hero_image_url","portrait_image_url"].includes(slot)){
        await saveSetting(slot,previews.full.url);await loadSettings();
      }else{
        const exif=await readExif(file);
        await checked(supabase.from("photos").insert({previews,...exif,title:file.name.replace(/\.[^.]+$/,""),category:$("#uploadCategory").value,image_url:previews.full.url,storage_path:previews.full.path,original_path:originalPath,published:$("#publishImmediately").checked,featured:slot==="featured",sort_order:Date.now()}));
      }
      status.textContent="Uploaded successfully";progress.value=100;
    }catch(err){/* Retain files on ambiguous network failure for manual recovery. */status.textContent=`Upload failed: ${err.message}`;status.style.color="#f18b56";console.error(err);}
  }
  uploading=false; await loadPhotos();toast("Upload queue finished. Check individual results.");
}
function openEdit(id){
  const p=currentPhotos.find(x=>x.id===id);if(!p)return;editingPhoto=p;initCrop(p);
  $("#editId").value=p.id;$("#editTitle").value=p.title||"";$("#editCategory").value=p.category||"other";$("#editDescription").value=p.description||"";
  $("#editCamera").value=p.camera||"";$("#editLens").value=p.lens||"";$("#editSettings").value=p.settings||"";$("#editLocation").value=p.location||"";$("#editStory").value=p.story||"";$("#editFeatured").checked=!!p.featured;
  $("#editMessage").textContent="";$("#editModal").classList.add("open");$("#editModal").setAttribute("aria-hidden","false");
}
function closeEdit(){$("#editModal").classList.remove("open");$("#editModal").setAttribute("aria-hidden","true");editingPhoto=null;}
async function togglePublish(id){
  const p=currentPhotos.find(x=>x.id===id);if(!p)return;
  const {error}=await supabase.from("photos").update({published:!p.published}).eq("id",id);
  if(error){toast(error.message);return;}await loadPhotos();toast(p.published?"Photograph unpublished":"Photograph published");
}
async function loadSettings(){
  const {data,error}=await supabase.from("site_settings").select("key,value");
  if(error)return;
  const s=Object.fromEntries((data||[]).map(x=>[x.key,x.value]));
  siteSettings=s;try{const w=JSON.parse(s.watermark_config||"{}");$("#watermarkEnabled").checked=w.enabled!==false;$("#watermarkOpacity").value=w.opacity??50;}catch{}if(!stripDirty)stripDraft=filmConfig(s.film_strip_config);
  $("#heroUrl").value=s.hero_image_url||"";$("#portraitUrl").value=s.portrait_image_url||"";renderAdminPhotos();renderLayout();
}
async function saveSetting(key,value){
  const {error}=await supabase.from("site_settings").upsert({key,value},{onConflict:"key"});
  if(error)throw error;
}

function renderLayout(){
  for(const [key,title,kind] of [["hero_image_url","01 / HOMEPAGE HERO IMAGE","hero"],["portrait_image_url","03 / YOUR PORTRAIT","gallery"]]){
    const zone=document.querySelector(`[data-slot="${key}"]`);const url=siteSettings[key];const p=currentPhotos.find(p=>p.image_url===url);
    zone.classList.toggle("has-slot-image",!!url);zone.setAttribute("role","button");zone.setAttribute("aria-label",`Change ${title}`);
    zone.innerHTML=url?`<div class="slot-photo"><img alt="Current ${esc(title)}" src="${esc(p?previewURL(p,"gallery"):url)}" style="${p&&kind==="hero"?cropStyle(p,kind):""}"></div><div class="slot-overlay"><span>${title}</span><b>Change image</b><small>Click or drop a replacement</small></div>`:`<span>${title}</span><b>Choose image</b><small>Click or drop a photograph here</small>`;
    if(p&&kind==="hero"){const b=document.createElement("button");b.type="button";b.className="slot-crop";b.dataset.cropEdit=p.id;b.textContent="Edit crop";b.onclick=e=>{e.stopPropagation();openEdit(p.id);cropMode="hero";$("#cropMode").value="hero";showCrop();};zone.append(b);}
  }
  renderFilmManager();
}
function renderFilmManager(){
  const manual=stripDraft.mode==="manual";$("#filmMode").value=stripDraft.mode;
  const chosen=filmPhotos(currentPhotos,stripDraft);const ids=manual?stripDraft.ids:chosen.map(p=>p.id);
  $("#filmSummary").textContent=`${chosen.length} photographs displayed${manual?` · ${ids.length-chosen.length} unavailable selections`:" · automatic featured-first order"}`;
  $("#filmPickerLabel").hidden=!manual;$("#filmAdd").hidden=!manual;$("#filmSave").disabled=stripSaving||!stripDirty;
  const picker=$("#filmPicker");const previous=picker.value;const available=currentPhotos.filter(p=>p.published&&!ids.includes(p.id));picker.innerHTML='<option value="">'+(available.length?'Choose a photograph…':'All published photographs already selected')+'</option>'+available.map(p=>`<option value="${esc(p.id)}">${esc(p.title||"Untitled")} — ${esc(p.category)}</option>`).join("");picker.value=available.some(p=>p.id===previous)?previous:"";
  $("#filmAdd").textContent="Browse gallery / add photographs";
  $("#filmAdd").disabled=!available.length;
  let hint=$("#filmPickerHint");if(!hint){hint=document.createElement("p");hint.id="filmPickerHint";$("#filmPickerLabel").after(hint);}hint.hidden=!manual;hint.textContent=available.length?`${available.length} published photographs available to add.`:"All published photographs are already selected, or none are published. Remove a selection or publish another gallery photograph to add it here.";
  const list=$("#filmSelected");list.innerHTML=ids.map((id,i)=>{const p=currentPhotos.find(x=>x.id===id);return `<article class="film-admin-card" data-film-id="${esc(id)}" draggable="${manual}">${p?`<div class="film-admin-image"><img loading="lazy" src="${esc(previewURL(p,"strip"))}" style="${cropStyle(p,"strip")}" alt="${esc(p.title)}"></div>`:""}<strong>${i+1}. ${esc(p?.title||"Unavailable photograph")}</strong>${p&&!p.published?"<small>Unpublished</small>":""}${manual?`<div class="film-actions"><button type="button" data-move="-1" ${i===0?"disabled":""} aria-label="Move earlier">↑</button><button type="button" data-move="1" ${i===ids.length-1?"disabled":""} aria-label="Move later">↓</button><button type="button" data-remove>Remove</button></div>`:""}</article>`;}).join("")||'<p>No photographs selected.</p>';
  list.querySelectorAll("[data-film-id]").forEach(card=>{const id=card.dataset.filmId;card.querySelectorAll("[data-move]").forEach(b=>b.onclick=()=>{const i=stripDraft.ids.indexOf(id),j=i+Number(b.dataset.move);if(j>=0&&j<stripDraft.ids.length){[stripDraft.ids[i],stripDraft.ids[j]]=[stripDraft.ids[j],stripDraft.ids[i]];filmChanged();}});const remove=card.querySelector("[data-remove]");if(remove)remove.onclick=()=>{stripDraft.ids=stripDraft.ids.filter(x=>x!==id);filmChanged();};if(manual){card.ondragstart=e=>{e.dataTransfer.setData("text/plain",id);e.dataTransfer.effectAllowed="move";};card.ondragover=e=>e.preventDefault();card.ondrop=e=>{e.preventDefault();const from=e.dataTransfer.getData("text/plain");const i=stripDraft.ids.indexOf(from),j=stripDraft.ids.indexOf(id);if(i<0||j<0||i===j)return;stripDraft.ids.splice(i,1);stripDraft.ids.splice(j,0,from);filmChanged();};}});
}
function filmChanged(){stripDirty=true;$("#filmMessage").textContent="Unsaved changes — click Save film strip.";renderFilmManager();}
function setupFilm(){
  $("#filmMode").onchange=e=>{if(e.target.value==="manual"&&!stripDraft.ids.length)stripDraft.ids=filmPhotos(currentPhotos,stripDraft).map(p=>p.id);stripDraft.mode=e.target.value;filmChanged();};
  $("#filmAdd").onclick=()=>{
    const available=currentPhotos.filter(p=>p.published&&!stripDraft.ids.includes(p.id));if(stripDraft.mode!=="manual"||!available.length)return;
    const dialog=document.createElement("dialog");dialog.style.cssText="width:min(760px,92vw);max-height:85vh;overflow:auto;background:#1b2028;color:#fff;border:1px solid #526174;padding:22px";
    dialog.innerHTML=`<h2>Select photographs</h2><p>Choose published gallery photographs to add. Existing selections are preserved.</p><div class="film-selected">${available.map(p=>`<label class="film-admin-card" style="cursor:pointer"><div class="film-admin-image"><img loading="lazy" src="${esc(previewURL(p,"strip"))}" alt="${esc(p.title)}"></div><strong>${esc(p.title||"Untitled")} — ${esc(p.category)}</strong><input type="checkbox" value="${esc(p.id)}" ${p.id===$("#filmPicker").value?"checked":""}> Select</label>`).join("")}</div><div style="display:flex;gap:10px;margin-top:16px"><button type="button" class="button-quiet" data-cancel>Cancel</button><button type="button" class="button-primary" data-confirm>Add selected photographs</button></div>`;
    document.body.append(dialog);dialog.addEventListener("close",()=>dialog.remove(),{once:true});dialog.querySelector("[data-cancel]").onclick=()=>dialog.close();dialog.querySelector("[data-confirm]").onclick=()=>{const selected=[...dialog.querySelectorAll("input:checked")].map(x=>x.value);if(!selected.length){toast("Select at least one photograph.");return;}for(const id of selected){if(!stripDraft.ids.includes(id)&&currentPhotos.some(p=>p.id===id&&p.published))stripDraft.ids.push(id);}dialog.close();filmChanged();};dialog.showModal();
  };
  $("#filmSave").onclick=async()=>{if(stripSaving)return;stripSaving=true;const value=JSON.stringify(stripDraft);renderFilmManager();try{await saveSetting("film_strip_config",value);siteSettings.film_strip_config=value;stripDirty=JSON.stringify(stripDraft)!==value;$("#filmMessage").textContent=stripDirty?"New unsaved changes.":"Saved. Refresh the public website.";renderAdminPhotos();}catch(e){$("#filmMessage").textContent=e.message;}finally{stripSaving=false;renderFilmManager();}};
}

function setupUpload(){
  const zone=$("#dropZone"),input=$("#fileInput");
  $("#browseButton").addEventListener("click",()=>input.click());
  zone.addEventListener("click",e=>{if(e.target!==$("#browseButton")&&e.target!==input)input.click();});
  zone.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" ")input.click();});
  input.addEventListener("change",()=>{uploadFiles(input.files);input.value="";});
  ["dragenter","dragover"].forEach(name=>zone.addEventListener(name,e=>{e.preventDefault();zone.classList.add("drag-over");}));
  ["dragleave","drop"].forEach(name=>zone.addEventListener(name,e=>{e.preventDefault();zone.classList.remove("drag-over");}));
  zone.addEventListener("drop",e=>uploadFiles(e.dataTransfer.files));
}

function setupAboutEditor(){
  const tile=document.querySelector('.layout-map-about > div:nth-child(2)');
  if(!tile)return;
  tile.setAttribute('role','button');tile.tabIndex=0;tile.style.cursor='pointer';
  tile.setAttribute('aria-label','Edit introduction and photography story');
  const hint=document.createElement('small');hint.textContent='Click to edit your About Me text';tile.append(hint);
  tile.addEventListener('mouseenter',()=>tile.style.borderColor='#aeb8c5');
  tile.addEventListener('mouseleave',()=>tile.style.borderColor='');
  let opening=false;
  async function open(){
    if(opening||document.querySelector('#aboutEditor'))return;
    opening=true;
    try{
      const [{data,error},response]=await Promise.all([supabase.from('site_settings').select('value').eq('key','about_intro').maybeSingle(),fetch('./index.html',{cache:'no-store'})]);
      if(error)throw error;if(!response.ok)throw new Error('Could not load existing About Me text.');
      const doc=new DOMParser().parseFromString(await response.text(),'text/html');
      const copy=doc.querySelector('.about-copy');if(!copy)throw new Error('About Me section not found.');
      const heading=copy.querySelector('h3');
      const defaults={kicker:copy.querySelector('.about-kicker').textContent,heading:heading.childNodes[0].textContent.trim(),headingSecond:heading.childNodes[2].textContent.trim(),emphasis:heading.querySelector('em').textContent,body:[...copy.querySelectorAll('p:not(.about-kicker)')].map(p=>p.textContent).join('\n\n')};
      const saved=data?JSON.parse(data.value):{};const values={...defaults,...saved};
      const dialog=document.createElement('dialog');dialog.id='aboutEditor';dialog.style.cssText='width:min(720px,92vw);max-height:85vh;overflow:auto;background:#1b2028;color:#fff;border:1px solid #526174;padding:22px';
      dialog.innerHTML=`<h2>Edit About Me</h2><p>Edit the text beside your portrait. Separate paragraphs with a blank line.</p><form style="display:grid;gap:12px"><label>Introduction label<input name="kicker"></label><label>Heading — first line<input name="heading"></label><label>Heading — second line<input name="headingSecond"></label><label>Italic heading ending<input name="emphasis"></label><label>Biography<textarea name="body" rows="12"></textarea></label><p role="status" data-status></p><div style="display:flex;gap:10px;flex-wrap:wrap"><button type="button" class="button-quiet" data-cancel>Cancel</button><button type="submit" class="button-primary">Save About Me</button></div></form>`;
      const form=dialog.querySelector('form');for(const key of Object.keys(defaults)){const el=form.elements.namedItem(key);el.value=typeof values[key]==='string'?values[key]:defaults[key];el.style.cssText='display:block;width:100%;box-sizing:border-box;margin-top:5px;padding:10px;background:#111419;color:#fff;border:1px solid #526174;font:inherit';}
      let saving=false;dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();});dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.querySelector('[data-cancel]').onclick=()=>{if(!saving)dialog.close();};
      form.onsubmit=async e=>{e.preventDefault();if(saving)return;saving=true;const button=form.querySelector('[type=submit]');button.disabled=true;const status=dialog.querySelector('[data-status]');status.textContent='Saving…';try{const value=JSON.stringify(Object.fromEntries(new FormData(form)));await saveSetting('about_intro',value);siteSettings.about_intro=value;dialog.close();toast('About Me saved. Refresh the public website.');}catch(err){status.textContent=err.message||'Unable to save.';}finally{saving=false;button.disabled=false;}};
      document.body.append(dialog);dialog.showModal();
    }catch(err){toast(err.message||'Unable to open About Me editor.');}finally{opening=false;}
  }
  tile.addEventListener('click',open);tile.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open();}});
}

function setupGearEditor(){
  const about=document.querySelector('.layout-map-about');if(!about)return;
  const tile=document.createElement('button');tile.type='button';tile.className='button-quiet';tile.style.cssText='width:100%;min-height:100px;border:1px dashed #526174;background:#202630;display:grid;place-content:center;gap:10px';
  tile.innerHTML='<span>ABOUT / EQUIPMENT</span><b>WHAT’S IN MY BAG</b><small>Click to edit camera equipment</small>';about.after(tile);
  let opening=false;
  tile.onclick=async()=>{
    if(opening||document.querySelector('#gearEditor'))return;opening=true;
    try{
      const [{data,error},response]=await Promise.all([supabase.from('site_settings').select('value').eq('key','gear_list').maybeSingle(),fetch('./index.html',{cache:'no-store'})]);
      if(error)throw error;if(!response.ok)throw new Error('Could not load equipment.');
      const doc=new DOMParser().parseFromString(await response.text(),'text/html');
      const list=doc.querySelector('.gear-list');if(!list)throw new Error('Equipment section not found.');
      const defaults=[...list.children].map(el=>({name:el.firstChild.textContent.trim(),description:el.querySelector('small')?.textContent||''}));
      let items=data?JSON.parse(data.value):defaults;if(!Array.isArray(items)||!items.every(x=>x&&typeof x.name==='string'&&typeof x.description==='string'))throw new Error('Invalid saved equipment data.');
      const dialog=document.createElement('dialog');dialog.id='gearEditor';dialog.style.cssText='width:min(720px,92vw);max-height:85vh;overflow:auto;background:#1b2028;color:#fff;border:1px solid #526174;padding:22px';
      dialog.innerHTML='<h2>Edit What’s in My Bag</h2><p>Update your equipment and experience. Changes appear after saving.</p><form><div data-items></div><button type="button" class="button-quiet" data-add>+ Add equipment</button><p role="status" data-status></p><div style="display:flex;gap:10px;flex-wrap:wrap"><button type="button" class="button-quiet" data-cancel>Cancel</button><button type="submit" class="button-primary">Save equipment</button></div></form>';
      const form=dialog.querySelector('form'),rows=dialog.querySelector('[data-items]'),status=dialog.querySelector('[data-status]');let saving=false;
      function render(){rows.replaceChildren();items.forEach((item,i)=>{const row=document.createElement('fieldset');row.style.cssText='display:grid;gap:8px;padding:12px;margin:12px 0;border:1px solid #526174;min-width:0';row.innerHTML='<legend>Equipment '+(i+1)+'</legend><label>Equipment name<input required maxlength="200"></label><label>Description<input maxlength="300"></label><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="button-quiet" data-up>↑ Move up</button><button type="button" class="button-quiet" data-down>↓ Move down</button><button type="button" class="button-quiet" data-remove>Remove</button></div>';const [name,description]=row.querySelectorAll('input');for(const input of [name,description])input.style.cssText='display:block;width:100%;box-sizing:border-box;padding:10px;background:#111419;color:#fff;border:1px solid #526174;font:inherit';name.value=item.name;description.value=item.description;name.oninput=()=>item.name=name.value;description.oninput=()=>item.description=description.value;const move=delta=>{[items[i],items[i+delta]]=[items[i+delta],items[i]];render();};const up=row.querySelector('[data-up]'),down=row.querySelector('[data-down]');up.disabled=i===0;down.disabled=i===items.length-1;up.onclick=()=>move(-1);down.onclick=()=>move(1);row.querySelector('[data-remove]').onclick=()=>{items.splice(i,1);render();};rows.append(row);});}
      render();dialog.querySelector('[data-add]').onclick=()=>{items.push({name:'',description:''});render();rows.lastElementChild.querySelector('input').focus();};dialog.querySelector('[data-cancel]').onclick=()=>{if(!saving)dialog.close();};dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();});dialog.addEventListener('close',()=>dialog.remove(),{once:true});
      form.onsubmit=async e=>{e.preventDefault();if(saving)return;if(items.some(x=>!x.name.trim())){status.textContent='Enter a name for every item.';return;}saving=true;const controls=[...form.querySelectorAll('button,input')].filter(x=>!x.disabled);controls.forEach(x=>x.disabled=true);status.textContent='Saving…';try{const value=JSON.stringify(items.map(x=>({name:x.name.trim(),description:x.description.trim()})));await saveSetting('gear_list',value);siteSettings.gear_list=value;dialog.close();toast('Equipment saved. Refresh the public website.');}catch(err){status.textContent=err.message||'Unable to save.';}finally{saving=false;controls.forEach(x=>x.disabled=false);}};
      document.body.append(dialog);dialog.showModal();
    }catch(err){toast(err.message||'Unable to open equipment editor.');}finally{opening=false;}
  };
}

async function init(){
  if(!supabase){setStatus("Add Supabase credentials in js/config.js");$("#loginMessage").textContent="Before signing in, follow the SETUP.md guide to connect Supabase.";return;}
  const {data:{session}}=await supabase.auth.getSession();
  if(session && session.user.email?.toLowerCase()===ADMIN_EMAIL.toLowerCase())showDashboard(session);else showLogin();
  supabase.auth.onAuthStateChange((_event,session)=>{if(session&&session.user.email?.toLowerCase()===ADMIN_EMAIL.toLowerCase())showDashboard(session);else showLogin();});
  $("#loginForm").addEventListener("submit",async e=>{e.preventDefault();message("#loginMessage","Signing in…");const {error}=await supabase.auth.signInWithPassword({email:$("#loginEmail").value.trim(),password:$("#loginPassword").value});message("#loginMessage",error?error.message:"");});
  $("#logoutButton").addEventListener("click",async()=>{await supabase.auth.signOut();});
  $("#refreshButton").addEventListener("click",loadDashboard);
  $("#adminCategoryFilter").addEventListener("change",renderAdminPhotos);
  // Remove only the redundant layout-map gallery tile; keep the actual gallery manager.
  document.querySelector(".layout-map > .layout-map-gallery[data-slot=gallery]")?.remove();
  setupUpload();setupFilm();setupAboutEditor();setupGearEditor();
  document.querySelectorAll('[data-slot]').forEach(zone=>{
    const slot=zone.dataset.slot;
    const choose=()=>{const input=document.createElement('input');input.type='file';input.accept='image/jpeg,image/png,image/webp,image/avif';input.multiple=['gallery','featured'].includes(slot);input.onchange=()=>uploadFiles(input.files,slot);input.click();};
    zone.addEventListener('click',e=>{if(e.target.closest('[data-crop-edit]'))return;choose();});zone.addEventListener('keydown',e=>{if(e.target===zone&&(e.key==='Enter'||e.key===' ')){e.preventDefault();choose();}});
    zone.addEventListener('dragover',e=>{e.preventDefault();zone.classList.add('slot-active');});zone.addEventListener('dragleave',()=>zone.classList.remove('slot-active'));zone.addEventListener('drop',e=>{e.preventDefault();zone.classList.remove('slot-active');uploadFiles(['gallery','featured'].includes(slot)?e.dataTransfer.files:[e.dataTransfer.files[0]].filter(Boolean),slot);});
  });
  $("#saveWatermark").addEventListener("click",async()=>{try{await saveSetting("watermark_config",JSON.stringify(watermark()));toast("Saved for new uploads. Apply protection to regenerate gallery images.");}catch(e){toast(e.message);}});
  $("#optimizeExisting").addEventListener("click",optimizeExisting);
  $("#cropMode").addEventListener("change",e=>{cropMode=e.target.value;showCrop();});
  for(const k of ["x","y","zoom"])$("#crop-"+k).addEventListener("input",()=>{cropDraft[cropMode]={...(cropDraft[cropMode]||{x:50,y:50,zoom:100}),[k]:Number($("#crop-"+k).value)};showCrop();});
  $("#cropReset").addEventListener("click",()=>{delete cropDraft[cropMode];showCrop();});
  $("#useHero").addEventListener("click",async()=>{if(!editingPhoto?.published){toast("Publish this photograph first.");return;}try{await saveSetting("hero_image_url",editingPhoto.image_url);await loadSettings();toast("Hero selected. Save crop details separately.");}catch(e){toast(e.message);}});
  $("#editClose").addEventListener("click",closeEdit);
  $("#editModal").addEventListener("click",e=>{if(e.target===$("#editModal"))closeEdit();});
  $("#editForm").addEventListener("submit",async e=>{
    e.preventDefault();if(!editingPhoto)return;
    const update={display_crop:cropDraft,title:$("#editTitle").value.trim(),category:$("#editCategory").value,description:$("#editDescription").value.trim(),camera:$("#editCamera").value.trim(),lens:$("#editLens").value.trim(),settings:$("#editSettings").value.trim(),location:$("#editLocation").value.trim(),story:$("#editStory").value.trim(),featured:$("#editFeatured").checked};
    const {error}=await supabase.from("photos").update(update).eq("id",editingPhoto.id);
    if(error){message("#editMessage",error.message);return;}closeEdit();await loadPhotos();toast("Photograph details saved.");
  });
  $("#deletePhoto").addEventListener("click",async()=>{
    if(!editingPhoto||!confirm("Delete this photograph from your portfolio? This cannot be undone."))return;
    const p=editingPhoto;
    const {error}=await supabase.from("photos").delete().eq("id",p.id);
    if(error){message("#editMessage",error.message);return;}
    if(p.storage_path)await supabase.storage.from(STORAGE_BUCKET).remove([p.storage_path,...Object.values(p.previews||{}).map(x=>x.path).filter(Boolean)]);
    if(p.original_path)await supabase.storage.from(PRIVATE_BUCKET).remove([p.original_path]);closeEdit();await loadPhotos();toast("Photograph deleted.");
  });
  $("#settingsForm").addEventListener("submit",async e=>{
    e.preventDefault();message("#settingsMessage","Saving…");
    try{
      await saveSetting("hero_image_url",$("#heroUrl").value.trim());
      await saveSetting("portrait_image_url",$("#portraitUrl").value.trim());


      await loadSettings();
      message("#settingsMessage","Saved. Refresh the public website to see your changes.");toast("Website details saved.");
    }catch(err){message("#settingsMessage",err.message);}
  });
}
init();
