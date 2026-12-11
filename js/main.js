import { filmConfig, filmPhotos } from "./film.js";
import { cropStyle, previewURL } from "./images.js";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY, STORAGE_BUCKET } from "./config.js";

const $ = (selector) => document.querySelector(selector);
const gallery = $("#galleryGrid");
const viewer = $("#imageViewer");
let photos = [];
let stripConfig=filmConfig();
let activeIndex = 0;
let supabase = null;

function escapeHTML(value="") {
  return String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function categoryName(value="other"){ return value.charAt(0).toUpperCase()+value.slice(1); }

function showEmpty(message="Your photographs will live here.") {
  gallery.innerHTML = `<div class="empty-state"><span>FH.</span><h3>${escapeHTML(message)}</h3><p>Upload photographs through the FrameHouseCinema admin website and they'll appear here automatically.</p></div>`;
}
function renderGallery(category="all") {
  const list = photos.filter(p => category==="all" || p.category===category);
  if (!list.length) { showEmpty(photos.length ? "Nothing in this collection yet." : undefined); return; }
  gallery.innerHTML = list.map(p => {
    const index = photos.findIndex(x=>x.id===p.id);
    return `<article class="gallery-card reveal visible" data-index="${index}" tabindex="0" role="button" aria-label="View ${escapeHTML(p.title)}"><img loading="lazy" style="${cropStyle(p,"gallery")}" decoding="async" src="${escapeHTML(previewURL(p,"gallery"))}" alt="${escapeHTML(p.title)}"><div class="gallery-overlay"><small>${escapeHTML(categoryName(p.category))}</small><h3>${escapeHTML(p.title || "Untitled photograph")}</h3></div></article>`;
  }).join("");
  gallery.querySelectorAll(".gallery-card").forEach(card => {
    const open = () => openViewer(Number(card.dataset.index));
    card.addEventListener("click", open);
    card.addEventListener("keydown", e => { if(e.key==="Enter"||e.key===" "){e.preventDefault();open();} });
  });
}
function renderFilmStrip() {
  const chosen = filmPhotos(photos,stripConfig);
  const track = $("#filmTrack");
  if (!chosen.length) {track.innerHTML="";track.classList.add("static-film");return;}
  const markup = chosen.map(p=>`<div class="film-cell"><img class="film-frame" style="${cropStyle(p,"strip")}" src="${escapeHTML(previewURL(p,"strip"))}" alt="${escapeHTML(p.title)}" decoding="async"></div>`).join("");
  const animate=chosen.length*242 >= track.parentElement.clientWidth && chosen.length>1;
  track.classList.toggle("static-film",!animate);
  track.innerHTML=`<div class="film-group">${markup}</div>`+(animate?`<div class="film-group" aria-hidden="true">${markup}</div>`:"");
}
function openViewer(index) {
  if(!photos.length) return;
  activeIndex = (index + photos.length) % photos.length;
  const p=photos[activeIndex];
  $("#viewerImage").src=p.image_url;
  $("#viewerImage").alt=p.title || "Portfolio photograph";
  $("#viewerCategory").textContent=categoryName(p.category);
  $("#viewerTitle").textContent=p.title || "Untitled photograph";
  $("#viewerDescription").textContent=p.description || "";
  $("#detailTitle").textContent=p.title || "Untitled photograph";
  $("#detailCamera").textContent=p.camera || "Not specified";
  $("#detailLens").textContent=p.lens || "Not specified";
  $("#detailSettings").textContent=p.settings || "Not specified";
  $("#detailLocation").textContent=p.location || "Not specified";
  $("#detailStory").textContent=p.story || "";
  viewer.classList.add("open"); viewer.setAttribute("aria-hidden","false"); document.body.style.overflow="hidden";
}
function closeViewer(){viewer.classList.remove("open");viewer.setAttribute("aria-hidden","true");document.body.style.overflow="";}
function moveViewer(delta){openViewer(activeIndex+delta);}
function setupInteractions(){
  $("#year").textContent=new Date().getFullYear();
  $("#menuToggle").addEventListener("click",()=>$("#mainNav").classList.toggle("open"));
  $("#mainNav").querySelectorAll("a").forEach(a=>a.addEventListener("click",()=>$("#mainNav").classList.remove("open")));
  $("#filters").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{$("#filters").querySelector(".active")?.classList.remove("active");b.classList.add("active");renderGallery(b.dataset.category);}));
  $("#viewerClose").addEventListener("click",closeViewer); $("#viewerPrev").addEventListener("click",()=>moveViewer(-1)); $("#viewerNext").addEventListener("click",()=>moveViewer(1));
  viewer.addEventListener("click",e=>{if(e.target===viewer)closeViewer();});
  document.addEventListener("keydown",e=>{if(!viewer.classList.contains("open"))return;if(e.key==="Escape")closeViewer();if(e.key==="ArrowRight")moveViewer(1);if(e.key==="ArrowLeft")moveViewer(-1);});
  const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add("visible");observer.unobserve(entry.target);}}),{threshold:.12});
  document.querySelectorAll(".reveal").forEach(el=>observer.observe(el));
}
async function loadSiteSettings(){
  if(!supabase)return;
  const {data}=await supabase.from("site_settings").select("key,value");
  const settings=Object.fromEntries((data||[]).map(x=>[x.key,x.value]));

  if(settings.about_intro){
    try{
      const v=JSON.parse(settings.about_intro),copy=$('.about-copy');
      if(typeof v.kicker==='string')copy.querySelector('.about-kicker').textContent=v.kicker;
      if(['heading','headingSecond','emphasis'].every(k=>typeof v[k]==='string')){
        const em=document.createElement('em');em.textContent=v.emphasis;
        copy.querySelector('h3').replaceChildren(document.createTextNode(v.heading),document.createElement('br'),document.createTextNode(v.headingSecond+' '),em);
      }
      if(typeof v.body==='string'){
        copy.querySelectorAll('p:not(.about-kicker)').forEach(p=>p.remove());
        const link=copy.querySelector('.text-link');for(const text of v.body.split(/\n\s*\n/).filter(t=>t.trim())){const p=document.createElement('p');p.textContent=text.trim();copy.insertBefore(p,link);}
      }
    }catch(error){console.warn('Unable to read About Me settings',error);}
  }
  if(settings.gear_list){
    try{
      const items=JSON.parse(settings.gear_list),list=$('.gear-list');
      if(list&&Array.isArray(items)&&items.every(x=>x&&typeof x.name==='string'&&typeof x.description==='string')){
        list.replaceChildren(...items.map(item=>{const span=document.createElement('span'),small=document.createElement('small');small.textContent=item.description;span.append(document.createTextNode(item.name+' '),small);return span;}));
      }
    }catch(error){console.warn('Unable to read equipment settings',error);}
  }
  stripConfig=filmConfig(settings.film_strip_config);renderFilmStrip();
  if(settings.hero_image_url){
    const heroPhoto=photos.find(p=>p.image_url===settings.hero_image_url);
    if(heroPhoto){const c=heroPhoto.display_crop?.hero||{};$("#heroImage").style.transformOrigin=`${Number(c.x??50)}% ${Number(c.y??50)}%`;$("#heroImage").style.backgroundPosition=`${Number(c.x??50)}% ${Number(c.y??50)}%`;$("#heroImage").style.setProperty("--hero-zoom",Math.max(1,Math.min(2,Number(c.zoom??100)/100)));}
$("#heroImage").style.setProperty("--hero-image",`url("${heroPhoto ? previewURL(heroPhoto,"gallery") : settings.hero_image_url}")`);$("#heroImage").classList.add("has-image");}
  if(settings.portrait_image_url){$("#portraitFrame").innerHTML=`<img src="${escapeHTML(settings.portrait_image_url)}" alt="Carter Gallagher portrait"><span class="frame-corner"></span>`;}

}
async function loadPhotos(){
  if(!supabase){showEmpty("Connect your Supabase project to get started.");return;}
  const {data,error}=await supabase.from("photos").select("*").eq("published",true).order("sort_order",{ascending:true}).order("created_at",{ascending:false});
  if(error){console.error(error);showEmpty("Your portfolio is getting ready.");return;}
  photos=data||[];
  renderGallery("all");
}
setupInteractions();
let resizeTimer; window.addEventListener("resize",()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(renderFilmStrip,200);});
const filmObserver=new IntersectionObserver(([entry])=>$("#filmTrack").classList.toggle("offscreen",!entry.isIntersecting));filmObserver.observe($("#filmTrack"));
setTimeout(()=>$("#loader").classList.add("done"),1500);
if(SUPABASE_URL.startsWith("https://") && SUPABASE_ANON_KEY.startsWith("eyJ") || (SUPABASE_URL.startsWith("https://") && SUPABASE_ANON_KEY.length>20)){
  supabase=createClient(SUPABASE_URL,SUPABASE_ANON_KEY);
  await loadPhotos(); await loadSiteSettings();
}else{showEmpty("Your portfolio is ready for its first photographs.");}
setTimeout(()=>$("#loader").classList.add("done"),500);

// Casual saving deterrents only; screenshots and network retrieval remain possible.
const protectedImage=e=>e.target.closest?.('img,#heroImage');
document.addEventListener('contextmenu',e=>{if(protectedImage(e))e.preventDefault();});
document.addEventListener('dragstart',e=>{if(protectedImage(e))e.preventDefault();});
document.addEventListener('keydown',e=>{if(viewer.classList.contains('open')&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s')e.preventDefault();});
