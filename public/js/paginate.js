// DOM-measured pagination. Uses a single-column continuation layout for long CVs.
// If an individual entry cannot fit a sheet, use native print fragmentation instead of clipping it.
const A4=[210,297], LETTER=[215.9,279.4];
const states=new WeakMap();
export function paginatePreview(root,html,size='a4',onGeometry=()=>{}){
  if(!root)return;
  const previous=states.get(root);if(previous){previous.observer?.disconnect();cancelAnimationFrame(previous.frame);}
  const state={};states.set(root,state);
  const [width,height]=size==='letter'?LETTER:A4;
  const source=document.createElement('template');source.innerHTML=html;
  const original=source.content.firstElementChild;if(!original)return;
  const canvas=root.closest('.cv-preview-scroll-area');
  // Render offscreen at full physical width, even when the mobile Edit tab hides the preview.
  const measure=document.createElement('div');measure.className='cv-paper-measure';document.body.append(measure);
  const stack=document.createElement('div');stack.className='cv-paper-stack';stack.style.setProperty('--paper-w',`${width}mm`);stack.style.setProperty('--paper-h',`${height}mm`);measure.append(stack);
  const makePage=(renderer)=>{const page=document.createElement('article');page.className='cv-paper-sheet';const inner=document.createElement('div');inner.className='cv-paper-content';inner.append(renderer);page.append(inner);stack.append(page);return {page,inner,renderer};};
  const fits=p=>p.inner.scrollHeight<=p.inner.clientHeight+1&&p.inner.scrollWidth<=p.inner.clientWidth+1;
  const nativeRenderer=original.cloneNode(true);let p=makePage(nativeRenderer);let fallback=false;
  if(!fits(p)){
    stack.replaceChildren();
    const originalHeader=original.querySelector('.cv-renderer__header');
    const name=original.querySelector('.cv-renderer__name')?.textContent||'CV';
    const sections=[...original.querySelectorAll('.cv-renderer__section')];
    // Prefer main-column order before secondary/sidebar information.
    sections.sort((a,b)=>Number(!!a.closest('aside,.cv-col-side'))-Number(!!b.closest('aside,.cv-col-side')));
    const shell=first=>{
      const r=original.cloneNode(false);for(const cls of [...r.classList])if(cls.startsWith('cv-renderer--layout-'))r.classList.remove(cls);r.classList.add('cv-renderer--layout-single-column','cv-paper-flow');
      if(first&&originalHeader){r.append(originalHeader.cloneNode(true));const photo=original.querySelector('.cv-sidebar-photo-wrap');if(photo)r.querySelector('header').append(photo.cloneNode(true));}
      else{const h=document.createElement('header');h.className='cv-paper-continuation';h.textContent=name+' — continued';r.append(h);}
      const body=document.createElement('main');body.className='cv-renderer__body';r.append(body);return {r,body};
    };
    let current;const next=()=>{const {r,body}=shell(stack.children.length===0);p=makePage(r);current=body;};next();
    if(!fits(p))fallback=true;
    outer:for(const section of sections){
      if(fallback)break;
      const heading=section.querySelector(':scope > h2');const content=[...section.children].filter(n=>n!==heading);
      // Skill/language groups can be split into smaller entries rather than overflowing a page.
      const units=content.flatMap(n=>n.matches('.cv-renderer__skills,.cv-renderer__languages-grid')?Array.from({length:Math.ceil(n.children.length/5)},(_,i)=>{const wrap=n.cloneNode(false);for(const child of [...n.children].slice(i*5,i*5+5))wrap.append(child.cloneNode(true));return wrap;}):[n]);
      let active=null;
      const begin=continued=>{const s=section.cloneNode(false);if(heading){const h=heading.cloneNode(true);if(continued)h.textContent+=' (continued)';s.append(h);}current.append(s);return s;};
      for(let i=0;i<units.length;i++){
        if(!active)active=begin(i>0);const unit=units[i].cloneNode(true);active.append(unit);
        if(fits(p))continue;
        unit.remove();if(active.children.length<=(heading?1:0))active.remove();
        next();active=begin(i>0);active.append(unit);
        if(!fits(p)){fallback=true;break outer;}
      }
    }
    if(fallback){stack.replaceChildren();const {r,body}=shell(true);for(const s of sections)body.append(s.cloneNode(true));stack.classList.add('cv-paper-native');stack.append(r);}
  }
  if(!fallback)[...stack.children].forEach((page,i)=>{const footer=document.createElement('footer');footer.className='cv-paper-number';footer.textContent=`${i+1} / ${stack.children.length}`;page.append(footer);});
  measure.remove();root.replaceChildren(stack);root.classList.add('cv-preview-paginated');root.style.transform='none';
  onGeometry({fallback,pages:fallback?null:stack.children.length});
  function fit(){if(!root.isConnected){state.observer?.disconnect();return;}const px=width*96/25.4;const available=canvas?.clientWidth||px;const padding=canvas?parseFloat(getComputedStyle(canvas).paddingLeft||0)+parseFloat(getComputedStyle(canvas).paddingRight||0):0;const zoom=Number(root.dataset.zoom||100)/100;stack.style.zoom=String(Math.max(.15,Math.min(1,(available-padding)/px))*zoom);}
  fit();if(canvas&&typeof ResizeObserver!=='undefined'){state.observer=new ResizeObserver(fit);state.observer.observe(canvas);}
  state.frame=requestAnimationFrame(fit);
}
export function setPaperZoom(root,zoom){if(!root)return;root.dataset.zoom=String(zoom);const stack=root.querySelector('.cv-paper-stack');const canvas=root.closest('.cv-preview-scroll-area');if(!stack||!canvas)return;const width=parseFloat(stack.style.getPropertyValue('--paper-w'))*96/25.4;const css=getComputedStyle(canvas);stack.style.zoom=String(Math.max(.15,Math.min(1,(canvas.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight))/width))*zoom/100);}
