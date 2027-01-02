// ══════════════════════════════════════════════
// THE PHOTO EDITOR
// ══════════════════════════════════════════════
// index.html loads this file, editor.css and editor.html the first time a photo
// is opened (see loadEditor there), so visitors never download the editor.
// It gives the page window.openFrameEditor(files, options); finished photos go
// to window._frameEditorSlotCallback when that is set, else to
// window.addFramedPhotos.
(function(){
  'use strict';
  // State
  let queue=[];
  let queueIdx=0;
  let results=[];
  let frameW=4, frameH=3;
  let isFree=false;

  // Per-image canvas state
  let imgEl=null;
  let canvasEl, ctx;
  let dispW=0, dispH=0;
  let scale=1;
  let minScale=1;
  let cx=0, cy=0;                 // image centre, in frame coordinates
  let straighten=0;               // degrees, -45..45
  let rotQuarter=0;               // number of 90-degree turns
  let flipH=1, flipV=1;
  let lockedRatio=null;      // when set, the frame aspect cannot be changed
  let ratioBase=[4,3];       // the chosen ratio, always stored long-edge first
  let portrait=false;        // whether that ratio is stood on its end
  let cancelled=false;       // true when the editor was dismissed, not completed
  let dragging=false, maskDragging=false, lastX=0, lastY=0;
  let pinchDist=null;
  let hintTimer=null;
  let hasInteracted=false;

  // ══ LOOKS & ADJUSTMENTS ══════════════════════
  // Every look is just a named set of adjustment values, so a preset and a
  // manual tweak run through exactly the same render path.
  // mask:1   — also offered inside masks, as in Lightroom's local adjustments
  // def/sub  — a setting for its parent control (Vignette's midpoint, say),
  //            with its own resting value; shown only while the parent is on
  // geometry — reshapes the photo itself; never taken from a look
  const ADJUSTMENTS=[
    {key:'lux',        name:'Lux',        min:0,    max:100, group:'look'},
    {key:'brightness', name:'Brightness', min:-100, max:100, group:'light', mask:1},
    {key:'contrast',   name:'Contrast',   min:-100, max:100, group:'light', mask:1},
    {key:'highlights', name:'Highlights', min:-100, max:100, group:'light', mask:1},
    {key:'shadows',    name:'Shadows',    min:-100, max:100, group:'light', mask:1},
    {key:'whites',     name:'Whites',     min:-100, max:100, group:'light', mask:1},
    {key:'blacks',     name:'Blacks',     min:-100, max:100, group:'light', mask:1},
    {key:'warmth',     name:'Warmth',     min:-100, max:100, group:'colour', mask:1},
    {key:'tint',       name:'Tint',       min:-100, max:100, group:'colour', mask:1},
    {key:'vibrance',   name:'Vibrance',   min:-100, max:100, group:'colour', mask:1},
    {key:'saturation', name:'Saturation', min:-100, max:100, group:'colour', mask:1},
    {key:'texture',    name:'Texture',    min:-100, max:100, group:'effects', mask:1},
    {key:'sharpen',    name:'Clarity',    min:-100, max:100, group:'effects', mask:1},
    {key:'dehaze',     name:'Dehaze',     min:-100, max:100, group:'effects', mask:1},
    {key:'vignette',   name:'Vignette',   min:-100, max:100, group:'effects'},
    {key:'vigMid',     name:'Midpoint',   min:0,    max:100, def:50, group:'effects', sub:'vignette'},
    {key:'vigRound',   name:'Roundness',  min:-100, max:100, def:0,  group:'effects', sub:'vignette'},
    {key:'vigFeather', name:'Feather',    min:0,    max:100, def:50, group:'effects', sub:'vignette'},
    {key:'vigHi',      name:'Highlights', min:0,    max:100, def:0,  group:'effects', sub:'vignette'},
    {key:'grain',      name:'Grain',      min:0,    max:100, group:'effects'},
    {key:'grainSize',  name:'Size',       min:0,    max:100, def:25, group:'effects', sub:'grain'},
    {key:'grainRough', name:'Roughness',  min:0,    max:100, def:50, group:'effects', sub:'grain'},
    {key:'fade',       name:'Fade',       min:0,    max:100, group:'effects'},
    {key:'sharpness',  name:'Sharpen',    min:-100, max:100, group:'detail', mask:1},
    {key:'shRadius',   name:'Radius',     min:0,    max:100, def:30, group:'detail', sub:'sharpness'},
    {key:'shDetail',   name:'Detail',     min:0,    max:100, def:25, group:'detail', sub:'sharpness'},
    {key:'shMask',     name:'Masking',    min:0,    max:100, def:0,  group:'detail', sub:'sharpness'},
    {key:'noise',      name:'Noise',      min:0,    max:100, group:'detail', mask:1},
    {key:'nrDetail',   name:'Detail',     min:0,    max:100, def:50, group:'detail', sub:'noise'},
    {key:'colorNoise', name:'Colour noise', min:0,  max:100, group:'detail'},
    {key:'persV',      name:'Vertical',   min:-100, max:100, group:'geometry'},
    {key:'persH',      name:'Horizontal', min:-100, max:100, group:'geometry'},
    {key:'distort',    name:'Distortion', min:-100, max:100, group:'geometry'},
  ];
  const ADJ_BY_KEY={}; ADJUSTMENTS.forEach(a=>ADJ_BY_KEY[a.key]=a);
  function adjDef(a){return a.def||0;}
  function adjVal(e,a){const v=e[a.key];return v==null?adjDef(a):v;}
  // Canvases the editor reads back every frame. Without the hint Chrome keeps
  // them on the GPU, and each getImageData becomes a slow readback.
  const RF={willReadFrequently:true};

  const LOOKS=[
    {id:'original', name:'Original', adj:{}},
    {id:'fern',     name:'Fern',     adj:{saturation:18, contrast:8,  warmth:-10, vignette:12}},
    {id:'meadow',   name:'Meadow',   adj:{brightness:6,  saturation:24, warmth:12, fade:6}},
    {id:'dusk',     name:'Dusk',     adj:{brightness:-6, contrast:14, warmth:18, vignette:26}},
    {id:'mist',     name:'Mist',     adj:{brightness:5,  contrast:-10, saturation:-14, fade:28}},
    {id:'ochre',    name:'Ochre',    adj:{warmth:30, saturation:10, contrast:6,  vignette:10}},
    {id:'tide',     name:'Tide',     adj:{warmth:-26, saturation:6, contrast:10, brightness:3}},
    {id:'field',    name:'Field',    adj:{saturation:-8, warmth:8, contrast:12, grain:16, vignette:8}},
    {id:'silver',   name:'Silver',   adj:{mono:1, contrast:16, brightness:4}},
    {id:'ash',      name:'Ash',      adj:{mono:1, contrast:-6, fade:20, grain:24}},
    // Social: bright everyday looks in the spirit of phone photo apps. Each is
    // a full grade, so it holds up on skin, foliage and sky alike.
    {id:'bloom', name:'Bloom', group:'social', adj:{brightness:16, contrast:-14, highlights:-18, shadows:24, saturation:-12, vibrance:6, tint:4},
      curve:{rgb:[[0,0.07],[0.5,0.58],[1,0.98]]},
      grade:{highlights:{h:330,s:22},shadows:{h:215,s:10},blend:60}},
    {id:'zest', name:'Zest', group:'social', adj:{contrast:22, vibrance:28, saturation:6, sharpen:10, highlights:-8, shadows:6},
      mix:{blue:{s:12,l:-8},green:{s:6}},
      grade:{shadows:{h:215,s:18},highlights:{h:45,s:6}}},
    {id:'coral', name:'Coral', group:'social', adj:{warmth:10, tint:12, contrast:-6, shadows:10, highlights:-12, saturation:-4, vibrance:8, fade:12},
      mix:{orange:{s:-6,l:8},red:{h:-10}},
      grade:{highlights:{h:12,s:30},midtones:{h:350,s:8},shadows:{h:300,s:8},blend:55}},
    {id:'lagoon', name:'Lagoon', group:'social', adj:{brightness:8, contrast:14, vibrance:12, warmth:4, shadows:6},
      mix:{green:{h:50,s:-20},aqua:{s:10},blue:{h:-20,s:10},orange:{s:8,l:4}},
      grade:{shadows:{h:190,s:34},highlights:{h:35,s:22},blend:50,balance:-5}},
    {id:'glow', name:'Glow', group:'social', adj:{sharpen:-30, texture:-12, brightness:6, contrast:-4, shadows:12, highlights:-14, warmth:18, vibrance:10, fade:8},
      grade:{highlights:{h:40,s:30},midtones:{h:30,s:10}}},
    {id:'frost', name:'Frost', group:'social', adj:{warmth:-18, tint:-2, contrast:10, brightness:4, whites:8, saturation:-10, vibrance:10, sharpen:8, highlights:-6},
      mix:{blue:{s:14,l:-6},aqua:{s:10},orange:{s:-10},yellow:{s:-20}},
      grade:{shadows:{h:220,s:16},highlights:{h:195,s:8}}},
    {id:'velvet', name:'Velvet', group:'social', adj:{contrast:20, brightness:-8, saturation:12, blacks:-12, vignette:22, highlights:-8},
      mix:{red:{h:-6,s:16,l:-4},magenta:{s:14},orange:{h:-4,s:6},purple:{s:10}},
      grade:{shadows:{h:290,s:24},highlights:{h:20,s:12},blend:50}},
    {id:'cocoa', name:'Cocoa', group:'social', adj:{warmth:16, saturation:-18, contrast:6, fade:16, highlights:-12, shadows:6},
      curve:{rgb:[[0,0.06],[0.5,0.5],[1,0.95]]},
      mix:{green:{h:-30,s:-50,l:-10},blue:{s:-50,l:-10},aqua:{s:-50},yellow:{h:-10,s:-20},orange:{s:6},red:{h:8,s:-10}},
      grade:{shadows:{h:25,s:22},highlights:{h:35,s:18},midtones:{h:30,s:8}}},
    // Retro: film and print looks. Instant print, seventies colour, cross-
    // processing, toy camera, sun-bleached, emerald film, an aged print, and
    // two toned black-and-whites.
    {id:'snapshot', name:'Snapshot', group:'retro', adj:{warmth:6, contrast:-6, saturation:-10, highlights:-10, vignette:16, grain:8},
      curve:{rgb:[[0,0.08],[0.25,0.27],[0.75,0.76],[1,0.95]],b:[[0,0.06],[1,0.92]]},
      grade:{highlights:{h:52,s:24},shadows:{h:190,s:14}}},
    {id:'rust', name:'Rust', group:'retro', adj:{warmth:26, tint:4, contrast:4, saturation:-6, fade:22, grain:12, vignette:18},
      curve:{rgb:[[0,0.07],[0.5,0.52],[1,0.93]],b:[[0,0.1],[1,0.82]]},
      mix:{blue:{h:-10,s:-30},green:{h:-24,s:-16},red:{h:6},orange:{s:6}},
      grade:{highlights:{h:40,s:20},shadows:{h:20,s:12}}},
    {id:'citrus', name:'Citrus', group:'retro', adj:{contrast:18, saturation:10, brightness:4, vignette:16},
      // cross-processing: red pulled into an S, blue flattened, so shadows go
      // blue and highlights yellow-green
      curve:{r:[[0,0],[0.25,0.2],[0.75,0.83],[1,1]],g:[[0,0],[0.5,0.54],[1,1]],b:[[0,0.11],[1,0.86]]},
      grade:{highlights:{h:65,s:18}}},
    {id:'ember', name:'Ember', group:'retro', adj:{contrast:26, saturation:18, vignette:48, vigMid:30, vigFeather:60, warmth:6, highlights:-6, blacks:-8},
      grade:{shadows:{h:220,s:10}}},
    {id:'dune', name:'Dune', group:'retro', adj:{brightness:10, contrast:-14, warmth:8, saturation:-26, highlights:-16, shadows:14, fade:30},
      curve:{rgb:[[0,0.1],[0.5,0.55],[1,0.94]]},
      mix:{blue:{s:-40,l:12},aqua:{s:-35},green:{h:-20,s:-35,l:6},yellow:{s:-14}},
      grade:{highlights:{h:45,s:16},shadows:{h:190,s:8}}},
    {id:'moss', name:'Moss', group:'retro', adj:{contrast:8, saturation:-4, fade:10, grain:10, highlights:-8, shadows:4},
      curve:{rgb:[[0,0.05],[0.3,0.29],[0.75,0.77],[1,0.96]]},
      mix:{green:{h:16,s:18,l:-14},yellow:{h:14,s:-6,l:-4},aqua:{s:8},orange:{s:-4,l:4},blue:{h:-8,s:-12}},
      grade:{shadows:{h:150,s:18},highlights:{h:48,s:10}}},
    {id:'relic', name:'Relic', group:'retro', adj:{warmth:8, tint:14, saturation:-20, contrast:-8, fade:24, grain:14, vignette:12, highlights:-8},
      // an old print whose cyan dye has faded: reds lifted, blues and greens gone
      curve:{r:[[0,0.08],[1,1]],g:[[0,0.02],[1,0.94]],b:[[0,0.06],[1,0.86]]},
      mix:{blue:{s:-40},green:{h:-10,s:-35},aqua:{s:-40}},
      grade:{highlights:{h:30,s:14},shadows:{h:340,s:16}}},
    {id:'pearl', name:'Pearl', group:'retro', adj:{mono:1, brightness:12, contrast:-4, shadows:18, highlights:-10, fade:10, grain:8},
      curve:{rgb:[[0,0.06],[0.5,0.58],[1,0.98]]},
      mix:{orange:{l:14},red:{l:6},blue:{l:10},green:{l:8}}},
    {id:'steel', name:'Steel', group:'retro', adj:{mono:1, contrast:20, sharpen:10, vignette:12},
      mix:{blue:{l:-24},orange:{l:8},green:{l:-6}},
      grade:{global:{h:208,s:18},shadows:{h:215,s:16},highlights:{h:195,s:6}}},
    // Pro looks use the full toolset: tone curves, the colour mixer and
    // three-way grading, so each is a complete grade rather than a tint
    {id:'cinema', name:'Cinema', group:'pro', adj:{contrast:12, saturation:-8, fade:6, vignette:14},
      curve:{rgb:[[0,0.035],[0.25,0.22],[0.75,0.8],[1,0.975]]},
      grade:{shadows:{h:192,s:40,l:-4},highlights:{h:34,s:34,l:2},blend:55,balance:-10}},
    {id:'golden', name:'Golden', group:'pro', adj:{warmth:16, vibrance:22, shadows:12, highlights:-12},
      grade:{highlights:{h:42,s:30},midtones:{h:30,s:10},blend:60}},
    {id:'moody', name:'Moody', group:'pro', adj:{brightness:-10, contrast:12, highlights:-20, sharpen:18, vignette:22, saturation:-6},
      mix:{green:{h:18,s:-38,l:-22},yellow:{h:-12,s:-20,l:-10},blue:{h:0,s:-20,l:-12}},
      grade:{shadows:{h:175,s:22},highlights:{h:40,s:12}}},
    {id:'matte', name:'Matte', group:'pro', adj:{contrast:-8, saturation:-10, grain:12},
      curve:{rgb:[[0,0.12],[0.3,0.3],[0.75,0.78],[1,0.94]]},
      grade:{highlights:{h:40,s:12},shadows:{h:220,s:10}}},
    {id:'alpine', name:'Alpine', group:'pro', adj:{dehaze:22, sharpen:16, vibrance:18, warmth:-8, highlights:-14},
      mix:{blue:{h:-4,s:18,l:-16},aqua:{h:0,s:10,l:-8}}},
    {id:'portra', name:'Portra', group:'pro', adj:{contrast:-6, warmth:6, vibrance:-6, grain:16, grainSize:35},
      curve:{rgb:[[0,0.05],[0.25,0.27],[0.7,0.72],[1,0.97]]},
      mix:{orange:{h:-4,s:-6,l:4},green:{h:12,s:-24,l:4},blue:{h:0,s:-12,l:0}},
      grade:{shadows:{h:205,s:10},highlights:{h:42,s:12}}},
    {id:'vivid', name:'Vivid', group:'pro', adj:{vibrance:34, saturation:8, contrast:14, dehaze:10, sharpen:10},
      mix:{green:{h:6,s:10,l:0},blue:{h:0,s:14,l:-6}}},
    {id:'nordic', name:'Nordic', group:'pro', adj:{warmth:-14, saturation:-22, contrast:-6, shadows:14, fade:10},
      grade:{shadows:{h:210,s:16},highlights:{h:200,s:8}}},
    {id:'noir', name:'Noir', group:'pro', adj:{mono:1, contrast:28, sharpen:14, vignette:24, grain:18},
      // the mixer runs before black-and-white, so it sets how each colour turns grey
      mix:{blue:{h:0,s:0,l:-40},aqua:{h:0,s:0,l:-20},orange:{h:0,s:0,l:12},red:{h:0,s:0,l:8}},
      curve:{rgb:[[0,0],[0.25,0.18],[0.75,0.84],[1,1]]}},
    {id:'sepia', name:'Sepia', group:'pro', adj:{mono:1, contrast:6, fade:12, grain:14},
      grade:{global:{h:34,s:30},shadows:{h:25,s:16}}},
  ];

  // Your own saved looks, kept alongside the built-ins
  const CUSTOM_KEY='ttl_custom_looks_v2', CUSTOM_KEY_V1='ttl_custom_looks_v1';
  let customLooks=[];
  function loadCustomLooks(){
    try{
      let raw=localStorage.getItem(CUSTOM_KEY);
      if(raw==null){
        // Blacks and Whites now run the way Lightroom's do; flip them in looks
        // saved before, so those looks keep exactly the appearance they had.
        const old=localStorage.getItem(CUSTOM_KEY_V1);
        const arr=old?JSON.parse(old):null;
        if(Array.isArray(arr)){
          arr.forEach(l=>{if(l&&l.adj){
            if(l.adj.blacks)l.adj.blacks=-l.adj.blacks;
            if(l.adj.whites)l.adj.whites=-l.adj.whites;}});
          raw=JSON.stringify(arr);
          try{localStorage.setItem(CUSTOM_KEY,raw);}catch(e){}
        }
      }
      customLooks=raw?JSON.parse(raw):[];
    }catch(e){customLooks=[];}
    if(!Array.isArray(customLooks))customLooks=[];
  }
  function saveCustomLooks(){
    try{localStorage.setItem(CUSTOM_KEY,JSON.stringify(customLooks));}catch(e){}
  }
  function allLooks(){return LOOKS.concat(customLooks);}

  function blankEdits(){
    const e={look:'original', strength:100, mono:0, masks:[], curve:null, mix:null,
             grade:null, points:null, heal:[], lens:null};
    ADJUSTMENTS.forEach(a=>e[a.key]=adjDef(a));
    return e;
  }
  // Live edit state for the image on screen
  let edits=blankEdits();
  let peeking=false;      // compare button held down
  let noiseTile=null;     // cached grain pattern
  const GRAIN_REF=520;    // render width the grain tile is calibrated for

  // ── Draft rendering while a gesture is in flight ──
  // Cost scales with the canvas backing store, and on a dpr-2 phone a full-
  // resolution preview lands around 15fps. Dropping to ~60% of the pixels
  // during a drag roughly triples the frame rate; the CSS size is unchanged so
  // it only looks slightly soft, and full resolution is restored on release.
  // The histogram and clipping overlay each cost a whole extra frame-buffer
  // read, so they sit out the drag entirely.
  let baseDpr=1, draftQuality=1, drafting=false, wheelIdle=null;

  function setRenderQuality(q){
    if(!canvasEl||!dispW||!dispH)return;
    draftQuality=q;
    const d=Math.max(0.5,baseDpr*q);
    const bw=Math.max(1,Math.round(dispW*d)), bh=Math.max(1,Math.round(dispH*d));
    canvasEl.width=bw; canvasEl.height=bh;
    ctx=canvasEl.getContext('2d',RF);
    // Scale by the ACTUAL ratio, not the requested one. The backing store is an
    // integer, so scaling by d leaves the last column/row fractionally covered
    // and antialiasing puts a semi-transparent hairline down the edge.
    ctx.scale(bw/dispW, bh/dispH);
  }

  function beginDraft(){
    if(drafting)return;
    drafting=true;
    setRenderQuality(0.6);
    draw();
  }
  function endDraft(){
    if(!drafting)return;
    drafting=false;
    setRenderQuality(1);
    draw();
  }

  // ── Frame-throttled drawing ──
  // Slider input and drag events fire far faster than the screen refreshes,
  // and a full re-render (with a per-pixel pass) is expensive. Coalesce.
  let drawPending=false, fullPending=false;
  function scheduleDraw(){
    fullPending=true;
    if(drawPending)return;
    drawPending=true;
    requestAnimationFrame(frameTick);
  }
  // only what is drawn over the photo changed (a cursor, a stroke in progress)
  function scheduleOverlay(){
    if(drawPending)return;
    drawPending=true;
    requestAnimationFrame(frameTick);
  }
  function frameTick(){
    drawPending=false;
    if(fullPending){fullPending=false;draw();}
    else redrawOverlays();
  }

  // ── Geometry snapshot, for per-photo state and undo ──
  function geoSnapshot(){
    return {straighten,rotQuarter,flipH,flipV,cx,cy,scale,frameW,frameH,isFree,
            ratioBase:ratioBase.slice(),portrait,freeR,dw:dispW};
  }
  function geoRestore(g){
    if(!g)return;
    straighten=g.straighten; rotQuarter=g.rotQuarter;
    flipH=g.flipH; flipV=g.flipV;
    frameW=g.frameW; frameH=g.frameH; isFree=g.isFree; freeR=g.freeR||null;
    if(g.ratioBase)ratioBase=g.ratioBase.slice();
    if(typeof g.portrait==='boolean')portrait=g.portrait;
    buildCanvas();
    minScale=minScaleFor();
    // places are in screen pixels: scale them if the photo was a different size
    // on screen then (another window, or picked up later on)
    const k=g.dw?dispW/g.dw:1;
    scale=Math.max(g.scale*k,minScale);
    cx=g.cx*k; cy=g.cy*k;
    clamp(); syncZoomUI(); syncRatioCards(); syncOrientationUI();
  }

  // ── Undo / redo ──
  let undoStack=[], redoStack=[];
  function snapshot(){return {edits:JSON.parse(JSON.stringify(edits)), geo:geoSnapshot()};}
  function pushHistory(){
    undoStack.push(snapshot());
    if(undoStack.length>40)undoStack.shift();
    redoStack.length=0;
    syncHistoryUI();
  }
  function restoreState(st){
    edits=JSON.parse(JSON.stringify(st.edits));
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    geoRestore(st.geo);
    syncEditUI(); syncGeoUI(); draw();
    if(currentTab==='mask')renderMaskUI();
  }
  window.feUndo=function(){
    if(!undoStack.length)return;
    redoStack.push(snapshot());
    restoreState(undoStack.pop());
    syncHistoryUI();
  };
  window.feRedo=function(){
    if(!redoStack.length)return;
    undoStack.push(snapshot());
    restoreState(redoStack.pop());
    syncHistoryUI();
  };
  function syncHistoryUI(){
    const u=document.getElementById('fe-undo-btn'), r=document.getElementById('fe-redo-btn');
    if(u)u.disabled=!undoStack.length;
    if(r)r.disabled=!redoStack.length;
  }

  // ── Clipping warning ──
  // Preview only; never drawn into the exported file.
  let showClipping=false;
  function paintClipping(){
    if(!ctx||!canvasEl)return;
    const w=canvasEl.width, h=canvasEl.height;
    if(!w||!h)return;
    const img=ctx.getImageData(0,0,w,h), d=img.data;
    let blown=0, crushed=0;
    for(let i=0;i<d.length;i+=4){
      const r=d[i],g=d[i+1],b=d[i+2];
      if(r>=250&&g>=250&&b>=250){d[i]=235;d[i+1]=60;d[i+2]=60;blown++;}
      else if(r<=4&&g<=4&&b<=4){d[i]=60;d[i+1]=110;d[i+2]=235;crushed++;}
    }
    ctx.putImageData(img,0,0);
    const badge=document.getElementById('fe-clip-badge');
    if(badge){
      const t=w*h;
      const pb=(blown/t*100), pc=(crushed/t*100);
      badge.textContent=(pb<0.05&&pc<0.05)?'No clipping'
        :('Clipped  '+pb.toFixed(1)+'% white  '+pc.toFixed(1)+'% black');
      badge.classList.toggle('warn',pb>=0.05||pc>=0.05);
    }
  }
  window.feToggleClipping=function(){
    showClipping=!showClipping;
    const b=document.getElementById('fe-clip-btn');
    if(b)b.classList.toggle('on',showClipping);
    const badge=document.getElementById('fe-clip-badge');
    if(badge)badge.style.display=showClipping?'':'none';
    draw();
  };

  // ── Live histogram ──
  let histPending=false;
  function updateHistogram(){
    const cv=document.getElementById('fe-histogram');
    if(!cv||currentTab!=='adjust'||histPending)return;
    histPending=true;
    requestAnimationFrame(()=>{
      histPending=false;
      try{
        const sw=canvasEl.width, sh=canvasEl.height;
        if(!sw||!sh)return;
        const d=canvasEl.getContext('2d').getImageData(0,0,sw,sh).data;
        const N=64, L=new Uint32Array(N), R=new Uint32Array(N), G=new Uint32Array(N), B=new Uint32Array(N);
        const step=Math.max(4,Math.floor(d.length/4/9000))*4;
        let n=0;
        for(let i=0;i<d.length;i+=step){
          const r=d[i],g=d[i+1],b=d[i+2];
          L[(0.2126*r+0.7152*g+0.0722*b)>>2]++; R[r>>2]++; G[g>>2]++; B[b>>2]++; n++;
        }
        lastHist={l:Array.from(L),r:Array.from(R),g:Array.from(G),b:Array.from(B)};
        // Size the bitmap to its box so it stays sharp at any width
        const dpr=Math.min(window.devicePixelRatio||1,2);
        const W=Math.max(60,cv.clientWidth), H=Math.max(24,cv.clientHeight);
        if(cv.width!==Math.round(W*dpr)||cv.height!==Math.round(H*dpr)){cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);}
        const c=cv.getContext('2d');
        c.setTransform(dpr,0,0,dpr,0,0);
        c.globalCompositeOperation='source-over';
        c.fillStyle='#181818'; c.fillRect(0,0,W,H);
        // Scale to the tallest bin away from the ends: a clipped end makes a
        // spike that used to flatten the rest of the graph into nothing.
        let pk=1;
        for(const arr of [R,G,B,L])for(let i=1;i<N-1;i++)pk=Math.max(pk,arr[i]);
        const area=(arr,fill)=>{
          c.beginPath(); c.moveTo(0,H);
          for(let i=0;i<N;i++){const x=(i+0.5)/N*W, y=H-Math.min(1,arr[i]/pk)*(H-3);c.lineTo(x,y);}
          c.lineTo(W,H); c.closePath(); c.fillStyle=fill; c.fill();
        };
        c.globalCompositeOperation='lighter';
        area(R,'rgba(200,60,55,.75)'); area(G,'rgba(60,170,70,.75)'); area(B,'rgba(55,95,210,.75)');
        c.globalCompositeOperation='source-over';
        c.beginPath();
        for(let i=0;i<N;i++){const x=(i+0.5)/N*W, y=H-Math.min(1,L[i]/pk)*(H-3);i?c.lineTo(x,y):c.moveTo(x,y);}
        c.strokeStyle='rgba(235,230,220,.55)'; c.lineWidth=1; c.stroke();
        // Clipping warnings, as in Lightroom: a lit corner means tones are lost
        const lim=n*0.004;
        const lowClip=R[0]>lim||G[0]>lim||B[0]>lim, highClip=R[N-1]>lim||G[N-1]>lim||B[N-1]>lim;
        const tri=(x,dir,on)=>{c.beginPath();c.moveTo(x,2);c.lineTo(x+dir*9,2);c.lineTo(x,11);c.closePath();
          c.fillStyle=on?(dir>0?'#6aa0ff':'#ff6a5a'):'rgba(255,255,255,.14)';c.fill();};
        tri(2,1,lowClip); tri(W-2,-1,highClip);
        if(secOpen.curve)drawCurve();
      }catch(e){}
    });
  }

  // Merge the chosen look (scaled by strength) with the manual offsets.
  function effective(e){
    const look=allLooks().find(l=>l.id===e.look)||LOOKS[0];
    const k=(e.strength==null?100:e.strength)/100;
    const out={mono:(look.adj.mono?1:0)*(k>0?1:0)};
    ADJUSTMENTS.forEach(a=>{
      if(a.def!=null){
        // A setting, not an amount: the photo's own choice wins, else the look's
        const own=adjVal(e,a);
        out[a.key]=(own!==a.def||look.adj[a.key]==null)?own:look.adj[a.key];
        return;
      }
      if(a.group==='geometry'){out[a.key]=e[a.key]||0;return;}
      const base=(look.adj[a.key]||0)*k;
      const v=base+(e[a.key]||0);
      out[a.key]=Math.max(a.min,Math.min(a.max,v));
    });
    out.monoAmount=(look.adj.mono?1:0)*k;
    // Structured edits: a look's curve blends toward a straight line with its
    // strength and the photo's own curve sits on top; mixer values add up.
    out.curves=[];
    if(look.curve&&k>0&&!curveIsIdentity(look.curve))out.curves.push({c:look.curve,k});
    if(e.curve&&!curveIsIdentity(e.curve))out.curves.push({c:e.curve,k:1});
    let mix=null;
    [[look.mix,k],[e.mix,1]].forEach(([m,f])=>{
      if(!m||!f)return;
      MIX_BANDS.forEach(bd=>{const src=m[bd.id];if(!src)return;
        mix=mix||{}; const t=mix[bd.id]=mix[bd.id]||{h:0,s:0,l:0};
        ['h','s','l'].forEach(q=>t[q]=Math.max(-100,Math.min(100,t[q]+(src[q]||0)*f)));});
    });
    out.mix=mixIsActive(mix)?mix:null;
    // Colour grading: the look's, scaled by strength, with the photo's on top
    out.grades=[];
    if(look.grade&&k>0&&gradeIsActive(look.grade))out.grades.push({g:look.grade,k});
    if(e.grade&&gradeIsActive(e.grade))out.grades.push({g:e.grade,k:1});
    out.points=pointsActive(e.points)?e.points:null;
    out.lens=(e.lens&&e.lens.on)?e.lens:null;
    return out;
  }

  function isEdited(e){
    if(e.look!=='original')return true;
    if((e.masks||[]).some(maskIsEdited))return true;
    if((e.heal||[]).length)return true;
    if(!curveIsIdentity(e.curve)||mixIsActive(e.mix))return true;
    if(gradeIsActive(e.grade)||pointsActive(e.points))return true;
    if(e.lens&&e.lens.on)return true;
    return ADJUSTMENTS.some(a=>adjVal(e,a)!==adjDef(a));
  }

  // Film grain as a tileable noise texture, built at the size it will be drawn
  // in device pixels. Size sets the grain's cell size; Roughness blends smooth
  // (interpolated) grains with hard-edged ones and a little per-pixel bite.
  // The random field is fixed per session, so preview and export match.
  function grainTile(cell,rough){
    const key=cell.toFixed(2)+'|'+rough.toFixed(2);
    if(noiseTile&&noiseTile.key===key)return noiseTile;
    const T=Math.max(64,Math.min(512,Math.round(cell*48)));
    const cells=Math.max(2,Math.round(T/cell));
    if(!grainTile.seedVals||grainTile.seedVals.length<cells*cells+T*T){
      grainTile.seedVals=new Float32Array(cells*cells+T*T+4096);
      for(let i=0;i<grainTile.seedVals.length;i++)grainTile.seedVals[i]=Math.random();
    }
    const R=grainTile.seedVals, g0=new Float32Array(T*T);
    const cs=T/cells;
    for(let y=0;y<T;y++){
      const gy=y/cs, y0=Math.floor(gy), fy=gy-y0, y1=(y0+1)%cells, sy=fy*fy*(3-2*fy);
      for(let x=0;x<T;x++){
        const gx=x/cs, x0=Math.floor(gx), fx=gx-x0, x1=(x0+1)%cells, sx=fx*fx*(3-2*fx);
        const a=R[(y0%cells)*cells+(x0%cells)], b=R[(y0%cells)*cells+x1], c2=R[y1*cells+(x0%cells)], e=R[y1*cells+x1];
        const smoothV=(a*(1-sx)+b*sx)*(1-sy)+(c2*(1-sx)+e*sx)*sy;
        // interpolation flattens the spread of values; stretch it back
        const sm=0.5+(smoothV-0.5)*1.7;
        const hard=a, fine=R[cells*cells+y*T+x];
        let g=sm*(1-rough)+hard*rough;
        g+= (fine-0.5)*0.45*rough;
        g0[y*T+x]=g<0?0:g>1?1:g;
      }
    }
    return noiseTile={key,T,g:g0};
  }

  // ── Tone & colour pipeline ───────────────────
  // Every slider that changes a pixel's tone or colour runs here, in one pass
  // and in the same code on every browser. Brightness, contrast and saturation
  // used to go through canvas CSS filters where the browser had them and a
  // separate loop where it didn't: two implementations of the same sliders,
  // and only one of them was ever tested.
  //
  // Order follows Lightroom: white balance, exposure, contrast, levels, then
  // highlights/shadows, the tone curve, the colour mixer, vibrance/saturation.
  // The per-channel parts collapse into lookup tables built once per render.
  // They are read between their entries, never at the nearest one: going from
  // one whole step to the next draws a line across a smooth sky. (The spare
  // entry at the end is the neighbour of a value right on the last one.)
  const lutR=new Float32Array(257), lutG=new Float32Array(257), lutB=new Float32Array(257);
  const lutHS=new Float32Array(257);
  let lutCR=null, lutCG=null, lutCB=null;
  const mixH=new Float32Array(361), mixS=new Float32Array(361), mixL=new Float32Array(361);
  function readAt(T,x){const i=x|0, a=T[i];return a+(T[i+1]-a)*(x-i);}

  const MIX_BANDS=[
    {id:'red',name:'Red',hue:0,css:'#e0483c'},   {id:'orange',name:'Orange',hue:30,css:'#ec8a2e'},
    {id:'yellow',name:'Yellow',hue:60,css:'#e3c83a'},{id:'green',name:'Green',hue:120,css:'#4fae46'},
    {id:'aqua',name:'Aqua',hue:180,css:'#3ab6b0'},{id:'blue',name:'Blue',hue:225,css:'#3f6fd6'},
    {id:'purple',name:'Purple',hue:270,css:'#8a4fd0'},{id:'magenta',name:'Magenta',hue:315,css:'#d04fa8'},
  ];

  // White balance as channel gains, the way a raw converter does it, rather
  // than a coloured wash laid over the photo. Normalised so a neutral grey
  // keeps its brightness: warmth changes colour, not exposure. The gains are
  // calibrated so a mid-grey shifts by the same amount the old wash gave it,
  // which keeps the built-in looks looking as they did.
  function wbGains(warmth,tint){
    const t=(warmth||0)/100, n=(tint||0)/100;
    const r=(1+0.17*t)*(1+0.10*n), g=1-0.20*n, b=(1-0.17*t)*(1+0.10*n);
    const L=0.2126*r+0.7152*g+0.0722*b;
    return [r/L,g/L,b/L];
  }

  function buildToneLUTs(v){
    const gains=wbGains(v.warmth,v.tint);
    // Exposure in stops, with a soft shoulder: highlights roll off instead of
    // clipping. +100 used to blow 85 of 254 tones of a grey ramp to white.
    const ex=Math.pow(2,(v.brightness||0)/125);
    // Contrast as an S-curve about mid-grey: a steeper middle and soft ends.
    // The old straight-line stretch threw 98 of 254 tones away at +100.
    const ka=Math.max(-1,Math.min(1,(v.contrast||0)/100))*0.75;
    // Levels, the way Lightroom runs them: Blacks + lifts the darkest tones,
    // Whites + brightens the lightest. Both used to run backwards.
    const bp=-(v.blacks||0)/100*0.5, wp=1-(v.whites||0)/100*0.5;
    const span=Math.max(1/255,wp-bp);
    const knee=0.75, R=1-knee;
    [[lutR,gains[0]],[lutG,gains[1]],[lutB,gains[2]]].forEach(([lut,gain])=>{
      const G=gain*ex, D=G-knee;
      for(let i=0;i<257;i++){
        let y=i/255*G;
        if(G>1&&y>knee){const d=y-knee; y=knee+d/(1+d*(D-R)/(R*D));}
        y=y-ka*Math.sin(2*Math.PI*y)/(2*Math.PI);
        lut[i]=(y-bp)/span*255;
      }
    });
    // Highlights and shadows nudge tones by how bright they already are. At
    // full strength the old scale turned pure white into mid-grey, and with
    // Highlights -100 and Shadows +100 together every tone landed on the same
    // grey. 0.7 keeps the slowest tone moving at 0.3: strong recovery, but the
    // order of tones always survives.
    const hi=(v.highlights||0)/100, sh=(v.shadows||0)/100;
    for(let i=0;i<257;i++){
      const t=i/255;
      // the lift fades out towards pure black, so black stays black instead of
      // turning into a grey veil over the darkest parts
      lutHS[i]=(hi*t*t+sh*(1-t)*(1-t)*(0.3+0.7*smooth(t/0.22)))*127.5*0.7;
    }
  }

  // ── Tone curve ──
  // Monotone cubic interpolation (Fritsch–Carlson): smooth through every
  // point, and never overshoots between them, so a steep bend cannot ring
  // into a tone reversal the way a plain spline does.
  function curveLUT(pts){
    const lut=new Float32Array(257);
    if(!pts||pts.length<2){for(let i=0;i<257;i++)lut[i]=i;return lut;}
    const P=pts.slice().sort((a,b)=>a[0]-b[0]);
    const n=P.length, xs=P.map(p=>p[0]), ys=P.map(p=>p[1]);
    const d=[], m=new Array(n).fill(0);
    for(let i=0;i<n-1;i++)d.push((ys[i+1]-ys[i])/Math.max(1e-6,xs[i+1]-xs[i]));
    m[0]=d[0]; m[n-1]=d[n-2];
    for(let i=1;i<n-1;i++)m[i]=(d[i-1]*d[i]<=0)?0:(d[i-1]+d[i])/2;
    for(let i=0;i<n-1;i++){
      if(d[i]===0){m[i]=0;m[i+1]=0;continue;}
      const a=m[i]/d[i], b=m[i+1]/d[i], s=a*a+b*b;
      if(s>9){const t=3/Math.sqrt(s);m[i]=t*a*d[i];m[i+1]=t*b*d[i];}
    }
    let seg=0;
    for(let i=0;i<257;i++){
      const x=i/255; let y;
      if(x<=xs[0])y=ys[0];
      else if(x>=xs[n-1])y=ys[n-1];
      else{
        while(seg<n-2&&x>xs[seg+1])seg++;
        const h=xs[seg+1]-xs[seg], t=(x-xs[seg])/h, t2=t*t, t3=t2*t;
        y=(2*t3-3*t2+1)*ys[seg]+(t3-2*t2+t)*h*m[seg]+(-2*t3+3*t2)*ys[seg+1]+(t3-t2)*h*m[seg+1];
      }
      lut[i]=Math.max(0,Math.min(1,y))*255;
    }
    return lut;
  }
  function curveIsIdentity(c){
    if(!c)return true;
    return ['rgb','r','g','b'].every(k=>{
      const p=c[k]; if(!p)return true;
      return p.every(q=>Math.abs(q[0]-q[1])<1e-4);
    });
  }
  // Master curve first, then each channel's own; a look's curve is blended
  // toward a straight line by its strength, then the photo's curve on top.
  function buildCurveLUTs(curves){
    if(!curves||!curves.length){lutCR=lutCG=lutCB=null;return false;}
    const chans=[0,1,2].map(()=>curveLUT(null)), in255=x=>x<0?0:x>255?255:x;
    curves.forEach(({c,k})=>{
      const M=curveLUT(c.rgb);
      [c.r,c.g,c.b].forEach((pts,ci)=>{
        const C=curveLUT(pts), out=chans[ci];
        for(let i=0;i<257;i++){
          const x=out[i];
          out[i]=x+(readAt(C,in255(readAt(M,in255(x))))-x)*k;
        }
      });
    });
    [lutCR,lutCG,lutCB]=chans;
    return true;
  }

  // ── Colour mixer ──
  // Hue, saturation and luminance for eight colour bands. A pixel's hue picks
  // the two nearest bands and blends between them, so a shift never shows a
  // seam. Everything depends on hue alone, so it is tabulated per degree.
  function buildMix(mix){
    if(!mix)return false;
    let any=false;
    for(let h=0;h<360;h++){
      let i=0;
      while(i<MIX_BANDS.length-1&&h>=MIX_BANDS[i+1].hue)i++;
      const a=MIX_BANDS[i], b=MIX_BANDS[(i+1)%MIX_BANDS.length];
      const bh=b.hue<=a.hue?b.hue+360:b.hue;
      const t=(h-a.hue)/(bh-a.hue);
      const va=mix[a.id]||{}, vb=mix[b.id]||{};
      const lerp=k=>((va[k]||0)*(1-t)+(vb[k]||0)*t)/100;
      mixH[h]=lerp('h')*30;          // up to 30 degrees either way
      mixS[h]=1+lerp('s');
      mixL[h]=lerp('l')*0.3;
      if(mixH[h]||mixS[h]!==1||mixL[h])any=true;
    }
    mixH[360]=mixH[0]; mixS[360]=mixS[0]; mixL[360]=mixL[0];
    return any;
  }
  function mixIsActive(mix){
    return !!mix&&MIX_BANDS.some(b=>{const v=mix[b.id];return v&&(v.h||v.s||v.l);});
  }

  // ── Colour grading ──
  // Three-way grading as in Lightroom: a hue and strength for shadows,
  // midtones and highlights (and one for the whole image), each with its own
  // luminance, plus Blending (how much the ranges overlap) and Balance (where
  // shadows end and highlights begin). Every tint is a colour with zero
  // luminance, so grading shifts colour without brightening or darkening.
  // It runs after saturation, so a black-and-white photo can still be toned.
  // Everything depends on the pixel's luminance alone, so it is three tables.
  const GRADE_REGIONS=['shadows','midtones','highlights','global'];
  const gradeR=new Float32Array(257), gradeG=new Float32Array(257), gradeB=new Float32Array(257);
  function gradeIsActive(g){
    return !!g&&GRADE_REGIONS.some(k=>{const r=g[k];return r&&((r.s||0)>0||(r.l||0)!==0);});
  }
  function hueChroma(h){
    const c=hslToRgb((((h||0)%360)+360)%360/360,1,0.5);
    const Y=0.2126*c[0]+0.7152*c[1]+0.0722*c[2];
    return [c[0]-Y,c[1]-Y,c[2]-Y];
  }
  function buildGradeLUT(grades){
    if(!grades||!grades.length)return false;
    gradeR.fill(0); gradeG.fill(0); gradeB.fill(0);
    grades.forEach(({g,k})=>{
      const blend=(g.blend==null?50:g.blend)/100, bal=(g.balance||0)/100;
      const q=4-2.7*blend;                 // overlap: 4 = tight ranges, 1.3 = wide
      const ex=Math.pow(2,-bal*1.2);       // balance moves the shadow/highlight split
      const R=GRADE_REGIONS.map((id,j)=>{
        const r=g[id]||{}, S=Math.max(0,Math.min(100,r.s||0))/100*k;
        return {id, c:S?hueChroma(r.h):[0,0,0], S:S*[0.30,0.22,0.25,0.20][j], Lm:(r.l||0)/100*k};
      });
      for(let i=0;i<257;i++){
        const L=Math.min(1,i/255), Lb=Math.pow(L,ex);
        const ws=Math.pow(1-Lb,q), wh=Math.pow(Lb,q), wm=Math.max(0,1-ws-wh);
        // pure black and pure white stay neutral; tones just inside them don't
        const pb=smooth(L/0.12), ph=1-0.6*smooth((L-0.85)/0.15);
        const tw=[ws*pb, wm*pb*ph, wh*ph, pb*ph], lw=[ws,wm,wh,1];
        let r=0,gg=0,b=0;
        R.forEach((reg,j)=>{
          const t=tw[j]*reg.S*255; r+=reg.c[0]*t; gg+=reg.c[1]*t; b+=reg.c[2]*t;
          const l=lw[j]*reg.Lm*0.22*255; r+=l; gg+=l; b+=l;
        });
        gradeR[i]+=r; gradeG[i]+=gg; gradeB[i]+=b;
      }
    });
    return true;
  }

  // ── Point colour ──
  // Pick a colour off the photo, then move just that colour: its hue,
  // saturation and luminance. Range sets how far around the picked hue,
  // saturation and lightness the change reaches; it fades out smoothly.
  function pointsActive(pts){
    return !!pts&&pts.some(p=>p&&(p.dh||p.ds||p.dl));
  }
  function pointFalloff(x){ return x>=1?0:x<=0.4?1:1-smooth((x-0.4)/0.6); }
  function pointWeight(p,hh,S,L,dd){
    const rg=(p.range==null?50:p.range)/100;
    let dh=Math.abs(hh-p.h); if(dh>180)dh=360-dh;
    let w=pointFalloff(dh/(10+30*rg));
    if(!w)return 0;
    w*=pointFalloff(Math.abs(S-p.s)/(0.18+0.5*rg));
    if(!w)return 0;
    w*=pointFalloff(Math.abs(L-p.l)/(0.2+0.5*rg));
    // greys have no real hue: keep them out unless a grey was picked
    if(p.s>0.08)w*=smooth((dd-0.02)/0.08);
    return w;
  }

  function needsPixelPass(v){
    return !!(v.brightness||v.contrast||v.saturation||v.vibrance||v.warmth||v.tint||
      v.highlights||v.shadows||v.blacks||v.whites||v.monoAmount>0||
      (v.curves&&v.curves.length)||mixIsActive(v.mix)||
      (v.grades&&v.grades.length)||v.points||v._showPoint!=null);
  }

  function hue2rgb(p,q,t){
    if(t<0)t+=1; else if(t>1)t-=1;
    return t<1/6?p+(q-p)*6*t:t<1/2?q:t<2/3?p+(q-p)*(2/3-t)*6:p;
  }
  function hslToRgb(h,s,l){
    const q=l<0.5?l*(1+s):l+s-l*s, p=2*l-q;
    const f=t=>{t=t<0?t+1:t>1?t-1:t;
      return t<1/6?p+(q-p)*6*t:t<1/2?q:t<2/3?p+(q-p)*(2/3-t)*6:p;};
    return [f(h+1/3),f(h),f(h-1/3)];
  }

  // Highlights and Shadows go by how bright a pixel's surroundings are, not
  // the pixel itself. Going by the pixel lifted the dark specks of a shadow
  // more than its light ones and pulled them together: shadows opened up, but
  // flat and grey. The surroundings come from an edge-keeping blur, so the
  // texture riding on them keeps its full contrast and no glow forms along a
  // ridge or a roofline. Returns the change in brightness for every pixel.
  function localToneShift(s,W,H){
    const n=W*H, Y=fbuf(20,n), B=fbuf(21,n);
    for(let i=0,p=0;p<n;i+=4,p++){
      const l=0.2126*readAt(lutR,s[i])+0.7152*readAt(lutG,s[i+1])+0.0722*readAt(lutB,s[i+2]);
      Y[p]=l<0?0:l>255?255:l;
    }
    const r=Math.max(2,Math.round(W*fvZ*0.02));
    guidedFast(Y,Y,B,W,H,r,30*30,Math.max(1,Math.round(r/5)),0);
    for(let p=0;p<n;p++){
      let b=B[p]; b=b<0?0:b>255?255:b;
      const dl=readAt(lutHS,b), l=Y[p];
      // the shift acts like light on the surroundings, so detail grows with a
      // lift instead of being left behind, within reason where it is very dark
      const g=Math.max(0.5,Math.min(1.6,(b+dl+6)/(b+6)));
      B[p]=dl+(l-b)*(g-1);
    }
    return B;
  }
  // Reads the frame s and writes d, which may be the same one.
  function pixelData(s,d,v,W,H){
    buildToneLUTs(v);
    const doHS=!!(v.highlights||v.shadows), n=W*H*4;
    const shift=doHS?localToneShift(s,W,H):null;
    const doCurve=buildCurveLUTs(v.curves);
    const doMix=buildMix(v.mix);
    const pts=(v.points||[]).filter(p=>p&&(p.dh||p.ds||p.dl));
    const showPt=(v._showPoint!=null&&v.points)?v.points[v._showPoint]:null;
    const doPts=pts.length>0||!!showPt;
    const doHSL=doMix||doPts;
    const doGrade=buildGradeLUT(v.grades);
    const sat=Math.max(0,(1+(v.saturation||0)/100)*(1-(v.monoAmount||0)));
    const vib=(v.vibrance||0)/100;
    const doSat=(sat!==1||vib!==0);
    for(let i=0;i<n;i+=4){
      let vis=1;
      let r=readAt(lutR,s[i]), g=readAt(lutG,s[i+1]), b=readAt(lutB,s[i+2]);
      if(doHS){
        let l=0.2126*r+0.7152*g+0.0722*b;
        l=l<0?0:l>255?255:l;
        const dl=shift[i>>2];
        // colour rises and falls with the light: adding the same to all three
        // channels washed the colour out of every shadow it opened
        const k=1+(Math.max(0.55,Math.min(1.9,(l+dl+10)/(l+10)))-1)*0.7, l2=l+dl;
        r=l2+(r-l)*k; g=l2+(g-l)*k; b=l2+(b-l)*k;
      }
      if(doCurve){
        r=readAt(lutCR,r<0?0:r>255?255:r); g=readAt(lutCG,g<0?0:g>255?255:g); b=readAt(lutCB,b<0?0:b>255?255:b);
      }
      if(doHSL){
        const R=(r<0?0:r>255?255:r)/255, G=(g<0?0:g>255?255:g)/255, B=(b<0?0:b>255?255:b)/255;
        const mx=Math.max(R,G,B), mn=Math.min(R,G,B), dd=mx-mn;
        if(dd>0.004){
          let hh=mx===R?((G-B)/dd)%6:mx===G?(B-R)/dd+2:(R-G)/dd+4;
          hh*=60; if(hh<0)hh+=360;
          let L=(mx+mn)/2, S=dd/(1-Math.abs(2*L-1)||1);
          if(S>1)S=1;
          // the luminance shift only acts on real colour, never on greys
          const cw=dd>=0.2?1:dd/0.2;
          if(doMix){
            const k=hh|0, f=hh-k;
            S=Math.min(1,S*(1+(mixS[k]+(mixS[k+1]-mixS[k])*f-1)*cw));
            L=Math.max(0,Math.min(1,L+(mixL[k]+(mixL[k+1]-mixL[k])*f)*cw));
            hh+=(mixH[k]+(mixH[k+1]-mixH[k])*f)*cw; hh-=Math.floor(hh/360)*360;
          }
          if(doPts){
            if(showPt)vis=pointWeight(showPt,hh,S,L,dd);
            for(let j=0;j<pts.length;j++){
              const p=pts[j], wt=pointWeight(p,hh,S,L,dd);
              if(!wt)continue;
              hh+=(p.dh||0)/100*45*wt; hh-=Math.floor(hh/360)*360;
              S=Math.max(0,Math.min(1,S*(1+(p.ds||0)/100*wt)));
              L=Math.max(0,Math.min(1,L+(p.dl||0)/100*0.35*wt*cw));
            }
          }
          // HSL back to RGB, inline: an array per pixel was most of the cost
          const q=L<0.5?L*(1+S):L+S-L*S, pp=2*L-q, hk=hh/360;
          r=hue2rgb(pp,q,hk+1/3)*255; g=hue2rgb(pp,q,hk)*255; b=hue2rgb(pp,q,hk-1/3)*255;
        }else if(showPt)vis=0;
      }
      if(doSat){
        const L=0.2126*r+0.7152*g+0.0722*b;
        let s=sat;
        if(vib!==0){
          const mx=Math.max(r,g,b), mn=Math.min(r,g,b), ch=(mx-mn)/255;
          // Vibrance favours dull colours over ones already saturated, and when
          // boosting it holds back skin tones (warm, red above green above blue).
          let wgt=1-(ch>1?1:ch);
          if(vib>0&&r>g&&g>b&&mx>mn){
            const hue=60*(g-b)/(mx-mn);
            if(hue>8&&hue<52)wgt*=0.35+0.65*Math.min(1,Math.abs(hue-30)/22);
          }
          s*=1+vib*wgt*(vib>0?1:1.3);
        }
        r=L+(r-L)*s; g=L+(g-L)*s; b=L+(b-L)*s;
      }
      if(doGrade){
        let l=0.2126*r+0.7152*g+0.0722*b;
        l=l<0?0:l>255?255:l;
        r+=readAt(gradeR,l); g+=readAt(gradeG,l); b+=readAt(gradeB,l);
      }
      if(vis<1){
        // "Show range": the picked colour stays, everything else goes dim grey
        const gy=(0.2126*r+0.7152*g+0.0722*b)*0.45+30;
        r=gy+(r-gy)*vis; g=gy+(g-gy)*vis; b=gy+(b-gy)*vis;
      }
      d[i]  =r<0?0:r>255?255:r;
      d[i+1]=g<0?0:g>255?255:g;
      d[i+2]=b<0?0:b>255?255:b;
      d[i+3]=s[i+3];
    }
  }

  // Draw the image under an arbitrary rotation/flip, centred at p.cx,p.cy
  function drawPlaced(c,p){
    c.save();
    c.translate(p.cx,p.cy);
    if(p.rot)c.rotate(p.rot);
    if(p.fh!==1||p.fv!==1)c.scale(p.fh||1,p.fv||1);
    c.drawImage(p.img,-p.w/2,-p.h/2,p.w,p.h);
    c.restore();
  }

  // ── Filters on float planes ──────────────────
  // Detail, noise and haze work all need whole-image float planes. Allocating
  // them per frame thrashes the garbage collector, so a small pool is reused.
  // A pooled plane can be longer than the image: only its first w*h entries
  // are ever read or written.
  let blurA=null, blurB=null;
  const fpool=[];
  function fbuf(i,n){
    let b=fpool[i];
    if(!b||b.length<n)b=fpool[i]=new Float32Array(n);
    return b;
  }

  // Box blur, clamped at the edges. The horizontal pass runs its edge pixels
  // separately so the long middle stretch has no bounds tests; the vertical
  // pass keeps running column sums and walks rows, which is far kinder to the
  // cache than striding down each column.
  let colSum=null;
  function boxBlurLuma(srcL,tmp,out,w,h,r){
    if(r<1){out.set(srcL.subarray(0,w*h));return;}
    const inv=1/(r*2+1);
    for(let y=0;y<h;y++){
      const row=y*w, first=srcL[row], last=srcL[row+w-1];
      let sum=first*(r+1);
      for(let i=1;i<=r;i++)sum+=srcL[row+(i<w?i:w-1)];
      const x1=Math.min(r,w), x2=Math.max(x1,w-r-1);
      let x=0;
      for(;x<x1;x++){
        tmp[row+x]=sum*inv;
        sum+=(x+r+1<w?srcL[row+x+r+1]:last)-first;
      }
      for(;x<x2;x++){
        tmp[row+x]=sum*inv;
        sum+=srcL[row+x+r+1]-srcL[row+x-r];
      }
      for(;x<w;x++){
        tmp[row+x]=sum*inv;
        sum+=last-(x-r>=0?srcL[row+x-r]:first);
      }
    }
    if(!colSum||colSum.length<w)colSum=new Float64Array(w);
    const cs=colSum;
    for(let x=0;x<w;x++)cs[x]=tmp[x]*(r+1);
    for(let i=1;i<=r;i++){const rr=(i<h?i:h-1)*w;for(let x=0;x<w;x++)cs[x]+=tmp[rr+x];}
    for(let y=0;y<h;y++){
      const row=y*w, ar=(y+r+1<h?y+r+1:h-1)*w, sr=(y-r>0?y-r:0)*w;
      for(let x=0;x<w;x++){
        out[row+x]=cs[x]*inv;
        cs[x]+=tmp[ar+x]-tmp[sr+x];
      }
    }
  }

  // Average-downsample a plane by an integer factor, and its bilinear inverse
  function shrinkPlane(src,w,h,dst,w2,h2,f){
    dst.fill(0,0,w2*h2);
    for(let y=0;y<h;y++){
      const row=y*w, end=row+w;
      for(let p=row,q=(y/f|0)*w2;p<end;q++){
        let s=0;
        for(const e=p+f<end?p+f:end;p<e;p++)s+=src[p];
        dst[q]+=s;
      }
    }
    for(let y2=0;y2<h2;y2++){
      const ch=Math.min(f,h-y2*f);
      for(let x2=0;x2<w2;x2++)dst[y2*w2+x2]/=ch*Math.min(f,w-x2*f);
    }
  }
  // Where each pixel of a line falls between cells f pixels wide: the cell on
  // its left, and how far on towards the next
  let upAt=null, upBy=null, upKey='';
  function spanCells(w,f){
    if(upKey===w+'/'+f)return;
    upKey=w+'/'+f; upAt=new Int32Array(w); upBy=new Float32Array(w);
    for(let x=0,top=Math.ceil(w/f)-1;x<w;x++){
      const g=Math.max(0,Math.min(top,(x+0.5)/f-0.5));
      upAt[x]=g; upBy[x]=g-(g|0);
    }
  }
  // out = a*I + b, with a and b given at 1/f size and interpolated up: down
  // first, between the two nearest rows, once a line; then across
  function applyCoeffsUp(A,B,w2,h2,f,I,out,w,h){
    spanCells(w,f);
    const at=upAt, by=upBy, ra=fbuf(11,w2+1), rb=fbuf(12,w2+1);
    for(let y=0;y<h;y++){
      const gy=Math.max(0,Math.min(h2-1,(y+0.5)/f-0.5)), y0=gy|0, t=gy-y0, row=y*w;
      const r0=y0*w2, r1=y0+1<h2?r0+w2:r0;
      for(let q=0;q<w2;q++){
        const a=A[r0+q], b=B[r0+q];
        ra[q]=a+(A[r1+q]-a)*t; rb[q]=b+(B[r1+q]-b)*t;
      }
      ra[w2]=ra[w2-1]; rb[w2]=rb[w2-1];
      if(I)for(let x=0;x<w;x++){
        const j=at[x], s=by[x], a=ra[j], b=rb[j];
        out[row+x]=(a+(ra[j+1]-a)*s)*I[row+x]+b+(rb[j+1]-b)*s;
      }else for(let x=0;x<w;x++){
        const j=at[x], b=rb[j];
        out[row+x]=b+(rb[j+1]-b)*by[x];
      }
    }
  }

  // Guided filter (He, Sun & Tang): smoothing that stops at edges. Inside a
  // window the output is a straight-line fit to the guide, so a region whose
  // variance is well above eps (an edge) passes through and a flatter one is
  // averaged. Built from box filters, so its cost does not grow with radius.
  // Leaves the window-averaged coefficients in aOut/bOut: q = a*I + b.
  function guidedCoeffs(I,P,w,h,r,eps,aOut,bOut,slot){
    const n=w*h, s=slot||0;
    const mI=fbuf(s,n), mP=fbuf(s+1,n), tmp=fbuf(s+2,n), cIP=fbuf(s+3,n), q=fbuf(s+4,n);
    boxBlurLuma(I,tmp,mI,w,h,r);
    if(P!==I)boxBlurLuma(P,tmp,mP,w,h,r);
    for(let i=0;i<n;i++)q[i]=I[i]*P[i];
    boxBlurLuma(q,tmp,cIP,w,h,r);
    if(P!==I){for(let i=0;i<n;i++)q[i]=I[i]*I[i];boxBlurLuma(q,tmp,aOut,w,h,r);}
    for(let i=0;i<n;i++){
      const mi=mI[i], mp=P!==I?mP[i]:mi;
      const vI=(P!==I?aOut[i]:cIP[i])-mi*mi, cov=cIP[i]-mi*mp;
      const a=cov/(vI+eps);
      cIP[i]=a; mP[i]=mp-a*mi;
    }
    boxBlurLuma(cIP,tmp,aOut,w,h,r);
    boxBlurLuma(mP,tmp,bOut,w,h,r);
  }
  function guidedFilter(I,P,out,w,h,r,eps,slot){
    const s=slot||0, n=w*h, A=fbuf(s+5,n), B=fbuf(s+6,n);
    guidedCoeffs(I,P,w,h,r,eps,A,B,s);
    for(let i=0;i<n;i++)out[i]=A[i]*I[i]+B[i];
  }  // The same filter with its coefficients worked out at 1/f size ("fast
  // guided filter", He & Sun): for the wide radii of Clarity and colour noise
  // the result is indistinguishable and the cost falls by about f squared.
  function guidedFast(I,P,out,w,h,r,eps,f,slot){
    const s=slot||0;
    if(f<=1){guidedFilter(I,P,out,w,h,r,eps,s);return;}
    const w2=Math.ceil(w/f), h2=Math.ceil(h/f), n2=w2*h2;
    const Is=fbuf(s+7,n2), Ps=P===I?Is:fbuf(s+8,n2);
    shrinkPlane(I,w,h,Is,w2,h2,f);
    if(P!==I)shrinkPlane(P,w,h,Ps,w2,h2,f);
    const A=fbuf(s+9,n2), B=fbuf(s+10,n2);
    guidedCoeffs(Is,Ps,w2,h2,Math.max(1,Math.round(r/f)),eps,A,B,s);
    applyCoeffsUp(A,B,w2,h2,f,I,out,w,h);
  }


  // ── Lux ──────────────────────────────────────
  // Adaptive local tone mapping, not a global curve. A blurred luminance copy
  // tells each pixel how bright its NEIGHBOURHOOD is; dark regions get lifted
  // hard, bright regions barely at all, so shadow detail opens up without the
  // sky washing out. Fine detail rides on top of the blurred mask rather than
  // being flattened by it, which is why the mask is blurred and not per-pixel.
  const luxGain=new Float32Array(257);

  function luxData(d,w,h,radius,amount){
    if(!w||!h||amount<=0)return;
    const n=w*h;
    if(!blurA||blurA.length<n){blurA=new Float32Array(n);blurB=new Float32Array(n);}
    const luma=fbuf(28,n);
    for(let i=0,p=0;p<n;i+=4,p++)
      luma[p]=0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2];
    // The neighbourhood brightness is a very wide blur, so it is worked out on
    // a small copy and interpolated back up: same result, a fraction the cost.
    const R=Math.max(2,Math.round(radius)), f=Math.max(1,Math.floor(R/10));
    if(f>1){
      const w2=Math.ceil(w/f), h2=Math.ceil(h/f), n2=w2*h2;
      const sm=fbuf(25,n2), t2=fbuf(26,n2), o2=fbuf(27,n2);
      shrinkPlane(luma,w,h,sm,w2,h2,f);
      boxBlurLuma(sm,t2,o2,w2,h2,Math.max(1,Math.round(R/f)));
      applyCoeffsUp(sm,o2,w2,h2,f,null,blurB,w,h);
    }else boxBlurLuma(luma,blurA,blurB,w,h,R);

    // gain as a function of local brightness: pow(L,1/g)/L, which tends to 1
    // as L tends to 1, so highlights are left alone for free.
    const g=1+amount*1.25;
    const invG=1/g;
    for(let i=0;i<257;i++){
      const L=Math.max(i,2)/255;
      luxGain[i]=Math.pow(L,invG)/L;
    }
    // Lifting luminance desaturates, so put a little colour back
    const satComp=1+amount*0.20;
    // Soft knee so recovered detail rolls into white instead of clipping
    const knee=224, span=255-knee;

    for(let i=0,p=0;p<n;i+=4,p++){
      const m=blurB[p], gn=readAt(luxGain,m<0?0:m>255?255:m);
      let r=d[i]*gn, gg=d[i+1]*gn, b=d[i+2]*gn;
      const lm=0.2126*r+0.7152*gg+0.0722*b;
      r=lm+(r-lm)*satComp; gg=lm+(gg-lm)*satComp; b=lm+(b-lm)*satComp;
      if(r>knee)r=knee+span*(1-span/(span+r-knee));
      if(gg>knee)gg=knee+span*(1-span/(span+gg-knee));
      if(b>knee)b=knee+span*(1-span/(span+b-knee));
      d[i]  =r<0?0:r>255?255:r;
      d[i+1]=gg<0?0:gg>255?255:gg;
      d[i+2]=b<0?0:b>255?255:b;
    }
  }

  // ── Detail: texture, clarity, sharpening ─────
  // All three add a luminance-only change, so colour never fringes, and they
  // share one read and one write of the canvas. Radii are fractions of the
  // canvas's own pixel width, so the preview, a phone and the export agree.
  function detailData(d,W,H,v){
    const FW=W*fvZ;
    const tex=v.texture||0, cla=v.sharpen||0, sh=v.sharpness||0, showM=!!v._showSharpMask;
    if(tex||cla||sh>0||showM){
      if(!W||!H)return;
      const n=W*H;
      const L=fbuf(20,n), D=fbuf(21,n), T=fbuf(22,n);
      for(let i=0,p=0;p<n;i+=4,p++)L[p]=0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2];
      D.fill(0,0,n);
      if(tex){
        // Texture: mid-sized detail only — a light blur minus an edge-aware
        // larger one — so skin and foliage change while edges and smooth
        // gradients don't. Negative smooths that band away.
        // (the larger one must smooth texture-sized swings, so its eps sits
        // above a typical texture's variance and below a real edge's)
        const r1=Math.max(1,Math.round(FW*0.0012)), r2=Math.max(2,Math.round(FW*0.008));
        guidedFast(L,L,T,W,H,r2,35*35,Math.max(1,Math.round(r2/6)),0);
        const F=fbuf(23,n); boxBlurLuma(L,fbuf(24,n),F,W,H,r1);
        const k=tex/100*(tex>0?1.6:1.0);
        for(let p=0;p<n;p++)D[p]+=(F[p]-T[p])*k;
      }
      if(cla){
        // Clarity: local contrast against an edge-preserving base layer. The
        // old box-blur version drew a bright halo along every strong edge
        // (a ridge against the sky); this one stops at the edge. Weighted to
        // the midtones so it does not clip blacks or whites.
        const rc=Math.max(2,Math.round(FW*0.012));
        guidedFast(L,L,T,W,H,rc,22*22,Math.max(1,Math.round(rc/6)),0);
        const k=cla/100*(cla>0?0.8:0.85);
        for(let p=0;p<n;p++){
          const l=L[p], x=l/127.5-1, mid=1-x*x*x*x;
          D[p]+=(l-T[p])*k*mid;
        }
      }
      if(sh>0||showM){
        // Sharpening as Lightroom splits it. Radius: how wide the edges it
        // finds. Detail: low values damp the big swings that cause halos,
        // high values let fine texture through at full strength. Masking:
        // limits sharpening to real edges so skies and skin stay smooth.
        const rs=FW*0.0012*(0.4+1.6*(v.shRadius==null?30:v.shRadius)/100);
        const B=fbuf(23,n); boxBlurLuma(L,fbuf(24,n),B,W,H,Math.max(1,Math.round(rs)));
        const det=(v.shDetail==null?25:v.shDetail)/100;
        const Tk=8+60*Math.pow(det,1.5);
        const mk=(v.shMask||0)/100, t0=Math.pow(mk,1.2)*45;
        const amt=sh/100*2.0*Math.min(1,rs);
        for(let y=0;y<H;y++){
          const row=y*W;
          for(let x=0;x<W;x++){
            const p=row+x;
            let m=1;
            if(mk>0){
              const g=Math.abs(B[x<W-1?p+1:p]-B[x>0?p-1:p])+Math.abs(B[y<H-1?p+W:p]-B[y>0?p-W:p]);
              m=smooth((g-t0)/12);
            }
            if(showM){T[p]=m;continue;}
            const dd=L[p]-B[p];
            D[p]+=amt*dd*Tk/(Tk+Math.abs(dd))*m;
          }
        }
      }
      if(showM){
        // Holding Masking shows what will be sharpened: white is sharpened
        for(let i=0,p=0;p<n;i+=4,p++)d[i]=d[i+1]=d[i+2]=T[p]*255;
      }else{
        for(let i=0,p=0;p<n;i+=4,p++){
          const dl=D[p];
          if(!dl)continue;
          const r=d[i]+dl, g=d[i+1]+dl, b=d[i+2]+dl;
          d[i]=r<0?0:r>255?255:r; d[i+1]=g<0?0:g>255?255:g; d[i+2]=b<0?0:b>255?255:b;
        }
      }
    }
    if(sh<0&&!showM)softenData(d,W,H,-sh/100);
  }

  // Negative Sharpen softens instead: three box passes make a near-Gaussian
  // blur. Inside a mask this is the way to throw a background out of focus.
  function softenData(d,W,H,amt){
    if(!W||!H)return;
    const rb=W*fvZ*0.012*Math.pow(amt,1.5);
    if(rb<0.3)return;
    const n=W*H;
    // a wide blur loses nothing by being worked out at a fraction of the size
    const f=Math.max(1,Math.floor(rb/3)), w2=Math.ceil(W/f), h2=Math.ceil(H/f), n2=w2*h2;
    const ch=fbuf(20,n), sm=fbuf(21,n2), o=fbuf(22,n2), tmp=fbuf(24,n2), up=fbuf(23,n);
    const ri=Math.max(1,Math.round(rb/f/1.7)), mixF=Math.min(1,rb);
    for(let k=0;k<3;k++){
      for(let i=k,p=0;p<n;i+=4,p++)ch[p]=d[i];
      if(f>1)shrinkPlane(ch,W,H,sm,w2,h2,f); else sm.set(ch.subarray(0,n));
      boxBlurLuma(sm,tmp,o,w2,h2,ri); boxBlurLuma(o,tmp,sm,w2,h2,ri); boxBlurLuma(sm,tmp,o,w2,h2,ri);
      if(f>1){applyCoeffsUp(sm,o,w2,h2,f,null,up,W,H);}else up.set(o.subarray(0,n));
      for(let i=k,p=0;p<n;i+=4,p++)d[i]=d[i]+(up[p]-d[i])*mixF;
    }
  }

  // ── Noise reduction ──────────────────────────
  // Luminance noise: the guided filter, so grain in flat areas is averaged
  // while edges survive; Detail trades smoothness for retained texture.
  // Colour noise: the colour planes are smoothed, steered by luminance edges
  // so colour cannot bleed across a boundary.
  // Noise lives at the scale of the camera's pixels. A preview drawn at a
  // fraction of them has already averaged most of it away, so the strength
  // follows ss, the number of output pixels per source pixel.
  function noiseData(d,W,H,v,ss){
    const amt=(v.noise||0)/100, camt=(v.colorNoise||0)/100;
    if(amt<=0&&camt<=0)return;
    if(!W||!H)return;
    const n=W*H;
    const Y=fbuf(20,n), Cb=fbuf(21,n), Cr=fbuf(22,n), O=fbuf(23,n);
    for(let i=0,p=0;p<n;i+=4,p++){
      const y=0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2];
      Y[p]=y; Cb[p]=d[i+2]-y; Cr[p]=d[i]-y;
    }
    const s=Math.max(0.15,Math.min(1,ss||1));
    if(amt>0){
      const det=(v.nrDetail==null?50:v.nrDetail)/100;
      const sig=amt*16*Math.pow(s,0.8)*(1.25-0.75*det);
      const r=Math.max(1,Math.round((1+2*amt)*Math.min(1,s*1.2)));
      guidedFilter(Y,Y,O,W,H,r,sig*sig+0.01,0);
      Y.set(O.subarray(0,n));
    }
    if(camt>0){
      // colour noise is blotchy and low in detail, so it is worked out at half
      // size, as a JPEG stores colour
      const rc=Math.max(1,Math.round(camt*8*s)), f=W*H>40000?2:1;
      const eps=Math.pow(10+40*camt,2);
      guidedFast(Y,Cb,O,W,H,rc*f,eps,f,0); Cb.set(O.subarray(0,n));
      guidedFast(Y,Cr,O,W,H,rc*f,eps,f,0); Cr.set(O.subarray(0,n));
    }
    for(let i=0,p=0;p<n;i+=4,p++){
      const y=Y[p], r=y+Cr[p], b=y+Cb[p], g=(y-0.2126*r-0.0722*b)/0.7152;
      d[i]=r<0?0:r>255?255:r; d[i+1]=g<0?0:g>255?255:g; d[i+2]=b<0?0:b>255?255:b;
    }
  }

  // ── Dehaze ───────────────────────────────────
  // The dark channel prior (He, Sun & Tang): in a haze-free photo almost every
  // patch has some channel near black, so how far a patch's darkest channel
  // sits above black measures the haze in front of it. That gives a
  // transmission map t and an airlight colour A, and the clear scene is
  // J = (I - A) / t + A. The map is estimated on a small copy and brought
  // back to full size with a guided upsample, which snaps it to the photo's
  // own edges (a ridgeline against the sky stays clean, with no halo).
  // Negative values lay haze in instead, more where the scene is already far.
  function minFilter(src,dst,w,h,r,tmp){
    for(let y=0;y<h;y++){
      const row=y*w;
      for(let x=0;x<w;x++){
        let m=Infinity;
        const a=Math.max(0,x-r), b=Math.min(w-1,x+r);
        for(let k=a;k<=b;k++){const q=src[row+k];if(q<m)m=q;}
        tmp[row+x]=m;
      }
    }
    for(let x=0;x<w;x++){
      for(let y=0;y<h;y++){
        let m=Infinity;
        const a=Math.max(0,y-r), b=Math.min(h-1,y+r);
        for(let k=a;k<=b;k++){const q=tmp[k*w+x];if(q<m)m=q;}
        dst[y*w+x]=m;
      }
    }
  }

  function dehazeData(d,W,H,amount){
    if(!amount||!W||!H)return;
    // 1. a small copy, block-averaged
    const f=Math.max(1,Math.round(Math.max(W,H)/360));
    const w2=Math.ceil(W/f), h2=Math.ceil(H/f), n2=w2*h2;
    const sr=new Float32Array(n2), sg=new Float32Array(n2), sb=new Float32Array(n2), cnt=new Float32Array(n2);
    for(let y=0;y<H;y++){
      const row2=(y/f|0)*w2;
      for(let x=0;x<W;x++){
        const i=(y*W+x)*4, q=row2+(x/f|0);
        sr[q]+=d[i]; sg[q]+=d[i+1]; sb[q]+=d[i+2]; cnt[q]++;
      }
    }
    const lum=new Float32Array(n2);
    for(let q=0;q<n2;q++){
      const k=1/(255*cnt[q]); sr[q]*=k; sg[q]*=k; sb[q]*=k;
      lum[q]=0.2126*sr[q]+0.7152*sg[q]+0.0722*sb[q];
    }
    // 2. airlight: the colour of the haziest 0.2% (highest dark channel)
    const rp=Math.max(2,Math.round(Math.max(w2,h2)*0.02*fvZ));
    const dmin=new Float32Array(n2), dark=new Float32Array(n2), tmp=new Float32Array(n2);
    for(let q=0;q<n2;q++)dmin[q]=Math.min(sr[q],sg[q],sb[q]);
    minFilter(dmin,dark,w2,h2,rp,tmp);
    const hist=new Uint32Array(1024);
    for(let q=0;q<n2;q++)hist[Math.min(1023,dark[q]*1023|0)]++;
    let want=Math.max(1,n2*0.002), thr=1023;
    for(;thr>0;thr--){want-=hist[thr];if(want<=0)break;}
    let Ar=0,Ag=0,Ab=0,An=0;
    for(let q=0;q<n2;q++)if((dark[q]*1023|0)>=thr){Ar+=sr[q];Ag+=sg[q];Ab+=sb[q];An++;}
    Ar=Math.max(0.25,Ar/An); Ag=Math.max(0.25,Ag/An); Ab=Math.max(0.25,Ab/An);
    // up close, the haze keeps the colour it has in the whole frame
    if(fvZ===1)hazeAir=[Ar,Ag,Ab]; else if(hazeAir)[Ar,Ag,Ab]=hazeAir;
    // 3. raw transmission from the airlight-normalised dark channel
    for(let q=0;q<n2;q++)dmin[q]=Math.min(sr[q]/Ar,sg[q]/Ag,sb[q]/Ab);
    minFilter(dmin,dark,w2,h2,rp,tmp);
    for(let q=0;q<n2;q++)dark[q]=1-0.95*Math.min(1,dark[q]);
    // 4. guided coefficients at the small size, steered by its luminance
    const A=new Float32Array(n2), B=new Float32Array(n2);
    guidedCoeffs(lum,dark,w2,h2,Math.max(2,rp*2),0.002,A,B,0);
    // 5. full size: t = a*Y + b, with a and b bilinearly upsampled
    const t0=0.22, k=Math.abs(amount), A3=[Ar*255,Ag*255,Ab*255];
    for(let y=0;y<H;y++){
      let gy=(y+0.5)/f-0.5; if(gy<0)gy=0; if(gy>h2-1)gy=h2-1;
      const y0=gy|0, y1=Math.min(h2-1,y0+1), fy=gy-y0;
      for(let x=0;x<W;x++){
        let gx=(x+0.5)/f-0.5; if(gx<0)gx=0; if(gx>w2-1)gx=w2-1;
        const x0=gx|0, x1=Math.min(w2-1,x0+1), fx=gx-x0;
        const i00=y0*w2+x0, i01=y0*w2+x1, i10=y1*w2+x0, i11=y1*w2+x1;
        const a=(A[i00]*(1-fx)+A[i01]*fx)*(1-fy)+(A[i10]*(1-fx)+A[i11]*fx)*fy;
        const b=(B[i00]*(1-fx)+B[i01]*fx)*(1-fy)+(B[i10]*(1-fx)+B[i11]*fx)*fy;
        const i=(y*W+x)*4;
        const Yp=(0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2])/255;
        let t=a*Yp+b; t=t<0.05?0.05:t>1?1:t;
        // I + (A - I) * m, either way: m is below 0 when haze comes off
        const m=amount>0?1-1/Math.max(t0,1-k*(1-t)):k*(0.3+0.5*(1-t));
        for(let ch=0;ch<3;ch++){
          const I=d[i+ch], J=I+(A3[ch]-I)*m;
          d[i+ch]=J<0?0:J>255?255:J;
        }
      }
    }
  }

  // How many output pixels each source pixel covers, for scale-aware filters
  function srcScale(c,w,p){
    const iw=(p.img&&(p.img._origW||p.img.naturalWidth||p.img.width))||p.w||1;
    return Math.max(0.01,(p.w*(c.canvas.width/Math.max(1,w)))/iw);
  }

  // ── The photo in fine numbers ────────────────
  // A photo has 256 steps to a channel, and a smooth sky uses only a few of
  // them: it arrives as flat patches one step apart, cut into the 8 and 16
  // pixel squares of its JPEG. Nobody sees those until an edit pulls them
  // apart. Then the sky turns to bands and squares, however finely the edit
  // itself is worked out. So where the photo is flat, the gradient behind the
  // patches is worked out again: the photo is averaged in cells of a few
  // pixels, each cell with those along its row and column that differ from it
  // by no more than a patch does, and the pixels move to what that gives. (A
  // JPEG keeps colour more coarsely than brightness, so colour may differ by
  // more.) Anything with texture or grain in it, and every edge, stays exactly
  // as it is, and no pixel moves further than such a step, so nothing that was
  // really in the photo is smoothed away.
  const CELLS=300;      // across the whole frame: the same at every zoom and in the export
  function refineFlat(F,W,H){
    const fw=W*fvZ, n=W*H;
    if(fw<CELLS)return;                        // a thumbnail
    const f=Math.max(1,Math.round(fw/CELLS)), st=Math.max(1,Math.round(fw/1200));
    const w=Math.ceil(W/f), h=Math.ceil(H/f), m=w*h;
    const L=fbuf(20,n), Q=new Float32Array(m), K=new Float32Array(m);
    // S: each cell's brightness, and its blue and red less that. Q: how much
    // its pixels differ from those beside and below them, for the same distance
    // in the photo whatever the size it is drawn at
    let S=[new Float32Array(m),new Float32Array(m),new Float32Array(m)], any=false;
    for(let i=0,p=0;p<n;i+=4,p++)L[p]=0.2126*F[i]+0.7152*F[i+1]+0.0722*F[i+2];
    const sk=f>3?2:1;                          // every other line says enough
    for(let y=0;y<H;y+=y%f+sk<f?sk:f-y%f){
      const row=y*W, dn=y+st<H?st*W:0;
      for(let x=0,q=(y/f|0)*w;x<W;q++){
        let a=0, b=0, c=0, e=0;
        for(const x1=x+f<W?x+f:W;x<x1;x++){
          const p=row+x, l=L[p], dx=l-L[x+st<W?p+st:p], dy=l-L[p+dn];
          a+=l; b+=F[p*4+2]-l; c+=F[p*4]-l; e+=(dx<0?-dx:dx)+(dy<0?-dy:dy);
        }
        S[0][q]+=a; S[1][q]+=b; S[2][q]+=c; Q[q]+=e;
      }
    }
    for(let y=0,q=0;y<h;y++)for(let x=0;x<w;x++,q++){
      const k=1/(Math.min(f,W-x*f)*Math.ceil(Math.min(f,H-y*f)/sk));
      S[0][q]*=k; S[1][q]*=k; S[2][q]*=k; Q[q]=Math.min(6,Q[q]*k*fw/(1200*st));
    }
    // K: 1 where a cell and those around it are flat, 0 where there is texture
    for(let y=0,q=0;y<h;y++)for(let x=0;x<w;x++,q++){
      let s=0, c=0;
      for(let j=y?y-1:0;j<=y+1&&j<h;j++)for(let i=x?x-1:0;i<=x+1&&i<w;i++){s+=Q[j*w+i];c++;}
      if((K[q]=1-smooth(s/c-0.5))>0)any=true;
    }
    if(!any)return;
    // along rows, then columns, as far as a square of colour reaches; and once
    // more, near by and less strictly, to round off what steps are left
    for(let k=0;k<4;k++)S=k<2?likeCells(S,K,w,h,k,4,1/2.25,1/36):likeCells(S,K,w,h,k-2,2,1/6.75,1/72);
    spanCells(W,f);
    const at=upAt, by=upBy, R=[0,0,0,0].map(()=>new Float32Array(w+1)), [rk,ry,ru,rv]=R, G=[K,...S];
    for(let y=0;y<H;y++){
      const gy=Math.max(0,Math.min(h-1,(y+0.5)/f-0.5)), r0=(gy|0)*w, r1=(gy|0)+1<h?r0+w:r0, t=gy-(gy|0);
      for(let j=0;j<4;j++){
        const r=R[j], g=G[j];
        for(let q=0;q<w;q++)r[q]=g[r0+q]+(g[r1+q]-g[r0+q])*t;
        r[w]=r[w-1];
      }
      for(let x=0,p=y*W;x<W;x++,p++){
        const j=at[x], s=by[x], k=rk[j]+(rk[j+1]-rk[j])*s;
        if(k<=0)continue;
        const i=p*4, l=L[p], u=F[i+2]-l, o=F[i]-l;
        const dy=ry[j]+(ry[j+1]-ry[j])*s-l, du=ru[j]+(ru[j+1]-ru[j])*s-u, dv=rv[j]+(rv[j+1]-rv[j])*s-o;
        // further off than a patch's step, it is something in the photo
        const a=dy<0?-dy:dy, c=du*du+dv*dv;
        let g=k;
        if(a>1.5)g*=1-smooth((a-1.5)/3);
        if(c>16)g*=1-smooth((c-16)/48);
        if(g<=0)continue;
        // the squares are mostly colour and faint texture, like fur in shadow,
        // is brightness, so where some may be left only the colour moves
        const Y=l+dy*(k<1?g*smooth((k-0.4)/0.6):g), r=Y+o+dv*g, b=Y+u+du*g, e=(Y-0.2126*r-0.0722*b)*(1/0.7152);
        F[i]=r<0?0:r>255?255:r; F[i+1]=e<0?0:e>255?255:e; F[i+2]=b<0?0:b>255?255:b;
      }
    }
  }
  // Each flat cell averaged with those up to r either way along its row (or
  // column), in pairs, one from each side: on an even slope a pair's middle is
  // the cell itself, so a soft edge keeps its softness. (Taking in whichever
  // neighbours are alike, one by one, pulls a slope apart into flat areas with
  // an edge between, as in a painting.) A pair counts less the further its
  // middle is from the cell, and not at all from 1/sqrt(iy) in brightness or
  // 1/sqrt(ic) in colour. Where a pair straddles a real edge, whichever of the
  // two is on the cell's side still counts
  function likeCells([Y,U,V],K,w,h,down,r,iy,ic){
    const m=w*h, y2=new Float32Array(m), u2=new Float32Array(m), v2=new Float32Array(m);
    const step=down?w:1, last=(down?h:w)-1;
    for(let y=0,q=0;y<h;y++)for(let x=0;x<w;x++,q++){
      const a=Y[q], b=U[q], c=V[q], at=down?y:x;
      let sy=0, su=0, sv=0, sw=1;
      if(K[q]>0)for(let k=1;k<=r;k++){
        const s=at>=k?q-k*step:q, t=at+k<=last?q+k*step:q;
        const y0=Y[s]-a, u0=U[s]-b, v0=V[s]-c, y1=Y[t]-a, u1=U[t]-b, v1=V[t]-c;
        const dy=(y0+y1)/2, du=(u0+u1)/2, dv=(v0+v1)/2;
        let g=1-dy*dy*iy-(du*du+dv*dv)*ic;
        if(g>0){g*=2*g;sy+=dy*g;su+=du*g;sv+=dv*g;sw+=g;continue;}
        g=1-y0*y0*iy-(u0*u0+v0*v0)*ic;
        if(g>0){g*=g;sy+=y0*g;su+=u0*g;sv+=v0*g;sw+=g;}
        g=1-y1*y1*iy-(u1*u1+v1*v1)*ic;
        if(g>0){g*=g;sy+=y1*g;su+=u1*g;sv+=v1*g;sw+=g;}
      }
      y2[q]=a+sy/sw; u2[q]=b+su/sw; v2[q]=c+sv/sw;
    }
    return [y2,u2,v2];
  }

  function lensParamKey(L){return L?[L.amount,L.range,L.boost,L.shape||'round'].join(','):'';}
  function lensShows(v,p){return lensActive(v,p)||!!(v._lensView&&p.lens&&p.lens.canvas);}

  // The photo where it is placed, as a frame of fine numbers: what every other
  // stage starts from. Noise reduction and dehaze act on it before any tone
  // work, the way a raw converter orders them, and lens blur follows. Each of
  // these steps is kept, so dragging a tone slider pays for none of them again
  // and a lens slider only for its own. What comes back may be one of those
  // kept, so it is read and never written on.
  // An export (p.once) is drawn once and its frames are large: it keeps none,
  // and what comes back is free to write on.
  // While the photo itself is being moved every frame is a new one, so its flat
  // areas wait until it comes to rest.
  let fineCache=null, baseCache=null, preCache=null, lastPlace='';
  function photoFrame(c,w,h,p,v){
    const W=c.canvas.width, H=c.canvas.height, n=W*H*4, keep=!p.once&&!!(p.img&&p.img._srcKey);
    const place=keep||p.once?[p.img._srcKey,w,h,p.cx,p.cy,p.w,p.h,p.rot,p.fh,p.fv].join('|'):'x';
    const moving=keep&&drafting&&place!==lastPlace;
    if(keep)lastPlace=place;
    let F=null, key=place+'|'+W+'x'+H+(moving?'|moving':'');
    const kept=old=>keep&&old&&old.key===key;
    // somewhere to write the next step, starting from F as it is
    const room=old=>{
      if(!keep&&F)return F;
      const B=keep&&old&&old.F.length===n?old.F:new Float32Array(n);
      if(F)B.set(F);
      return B;
    };
    if(kept(fineCache))F=fineCache.F;
    else{
      c.save();
      c.beginPath();c.rect(0,0,w,h);c.clip();
      drawPlaced(c,p);
      c.restore();
      const d=c.getImageData(0,0,W,H).data;
      F=room(fineCache); F.set(d);
      if(!moving)refineFlat(F,W,H);
      if(keep)fineCache={key,F};
    }
    if((v.noise||0)>0||(v.colorNoise||0)>0||v.dehaze){
      key+='|'+[v.noise,v.nrDetail,v.colorNoise,v.dehaze].join(',');
      if(kept(baseCache))F=baseCache.F;
      else{
        F=room(baseCache);
        photoStages(F,W,H,v,srcScale(c,w,p));
        if(keep)baseCache={key,F};
      }
    }
    if(lensShows(v,p)){
      const from=key+'|'+p.lens.ver;
      key+='|L'+[p.lens.ver,p.lens.fd,p.lens.protect,p.lens.hs,lensParamKey(v.lens),v._lensView?1:0].join(',');
      if(kept(preCache))return preCache.F;
      const d=toBytes(F,new Uint8ClampedArray(n),W,H);
      F=room(preCache);
      lensData(d,F,W,H,placeLensMaps(c,w,h,p),v.lens||{amount:0},
        {fd:p.lens.fd,protect:p.lens.protect,kind:p.lens.kind,hs:p.lens.hs},from,!!v._lensView);
      if(keep)preCache={key,F};
    }
    return F;
  }
  function photoStages(F,W,H,v,ss){
    if((v.noise||0)>0||(v.colorNoise||0)>0)noiseData(F,W,H,v,ss);
    if(v.dehaze)dehazeData(F,W,H,Math.max(-1,Math.min(1,v.dehaze/100)));
  }

  // ── Finishing: fade, vignette, grain ─────────
  function finishData(d,W,H,v,ox,oy){
    const fade=v.fade||0, vig=v.vignette||0;
    if((fade>0||vig)&&W&&H){
      // Fade lifts the blacks only, the way film does. Warm for colour work,
      // neutral as a look goes monochrome so black-and-white stays clean.
      const m=v.monoAmount||0;
      const fr=Math.round(60-4*m), fg=Math.round(55+m), fb=Math.round(47+9*m);
      const fa=Math.min(1,fade/100*0.5);
      // Vignette. Midpoint: where the falloff begins. Feather: how gradual.
      // Roundness: 0 follows the frame's shape, + towards a circle, - towards
      // a rectangle. Highlights: keeps bright areas bright inside a dark
      // vignette, as with a real lens. Negative amounts lighten the edges.
      const a=vig/100, mid=(v.vigMid==null?50:v.vigMid)/100, fe=(v.vigFeather==null?50:v.vigFeather)/100;
      const ro=(v.vigRound||0)/100, hp=(v.vigHi||0)/100;
      const rin=0.12+0.6*mid, span=0.08+fe;      // defaults: 0.42 to 1.0
      const hw=W*fvZ/2, hh=H*fvZ/2, R=Math.sqrt(hw*hw+hh*hh), ccx=(ox||0)+hw, ccy=(oy||0)+hh;
      for(let y=0;y<H;y++){
        const py=y+0.5-ccy, vy=py/hh;
        for(let x=0;x<W;x++){
          const i=(y*W+x)*4;
          let r=d[i], g=d[i+1], b=d[i+2];
          if(fa>0){
            r+=(r<fr?fr-r:0)*fa; g+=(g<fg?fg-g:0)*fa; b+=(b<fb?fb-b:0)*fa;
          }
          if(vig){
            const px=x+0.5-ccx, ux=px/hw;
            const de=Math.sqrt(ux*ux+vy*vy)*0.70710678;
            let dist;
            if(ro>=0)dist=de+(Math.sqrt(px*px+py*py)/R-de)*ro;
            else{const dr=Math.max(ux<0?-ux:ux,vy<0?-vy:vy);dist=de+(dr-de)*(-ro);}
            let t=(dist-rin)/span;
            if(t>0){
              if(t>1)t=1;
              let k=0.72*(a<0?-a:a)*t;
              if(a>0){
                if(hp>0)k*=1-hp*smooth(((0.2126*r+0.7152*g+0.0722*b)-140)/115);
                r*=1-k; g*=1-k; b*=1-k;
              }else{
                r+=(255-r)*k; g+=(255-g)*k; b+=(255-b)*k;
              }
            }
          }
          d[i]=r; d[i+1]=g; d[i+2]=b;
        }
      }
    }
  }
  function grainData(d,W,H,v,ox,oy){
    // Grain over everything, as on film. Cell size is a fraction of the
    // canvas width, so the grain looks the same on the preview and export.
    // It is laid on as an overlay: most in the midtones, none in pure black or
    // white. ox, oy: where the frame's corner is, so it stays put on the photo.
    const size=(v.grainSize==null?25:v.grainSize)/100, rough=(v.grainRough==null?50:v.grainRough)/100;
    const {T,g}=grainTile(Math.max(0.6,(W*fvZ/GRAIN_REF)*(0.4+2.4*size)),rough);
    const k=Math.min(1,v.grain/100*0.42), from=o=>((Math.round(-o)%T)+T)%T, x0=from(ox), y0=from(oy);
    for(let y=0,i=0;y<H;y++){
      const row=((y+y0)%T)*T;
      for(let x=0,t=x0;x<W;x++,i+=4){
        const a=(2*g[row+t]-1)*k, r=d[i], gg=d[i+1], b=d[i+2];
        d[i]=r+(r<127.5?r:255-r)*a; d[i+1]=gg+(gg<127.5?gg:255-gg)*a; d[i+2]=b+(b<127.5?b:255-b)*a;
        if(++t===T)t=0;
      }
    }
  }

  // ── Back to 256 steps ──
  // Rounding alone would bring bands back: every pixel between two steps would
  // go the same way until the tone crosses the middle, and then all the other.
  // So a fixed pattern of less than half a step goes on first. The share of
  // pixels going each way then follows the tone, and the eye sees the tone.
  // The pattern is even, without clumps ("blue noise"); the same on every
  // render, so nothing shimmers while a slider moves; and the same for all
  // three channels, so greys stay grey. A tone right on a step stays there.
  const DITHER=64;
  let dither=null;
  function ditherTile(){
    if(dither)return dither;
    const S=DITHER, n=S*S, a=new Float32Array(n), b=new Float32Array(n), order=new Uint16Array(n);
    for(let i=0,s=1;i<n;i++){s=(Math.imul(s,1664525)+1013904223)|0;a[i]=(s>>>8)/16777216;order[i]=i;}
    // take out of a random pattern what is smooth in it, spread what is left
    // evenly again, and repeat
    const w=[1,4,7,4,1];
    for(let k=0;k<6;k++){
      for(let y=0;y<S;y++)for(let x=0;x<S;x++){
        let s=0;
        for(let j=0;j<5;j++)for(let i=0;i<5;i++)s+=w[j]*w[i]*a[((y+j-2+S)%S)*S+(x+i-2+S)%S];
        b[y*S+x]=a[y*S+x]-s/289;
      }
      order.sort((p,q)=>b[p]-b[q]);
      for(let r=0;r<n;r++)a[order[r]]=(r+0.5)/n;
    }
    // from just above 0 to just below 1: what is cut off after it is a rounding
    for(let i=0;i<n;i++)a[i]=0.002+a[i]*0.996;
    return dither=a;
  }
  function toBytes(F,d,W,H){
    // the four bytes of a pixel go in together, which is twice as quick. What
    // is in F lies within 0..255 already, and with the pattern stays there
    const N=ditherTile(), px=new Int32Array(d.buffer,d.byteOffset,W*H);
    for(let y=0,i=0,p=0;y<H;y++){
      const row=(y%DITHER)*DITHER;
      for(let x=0;x<W;x++,i+=4,p++){
        const z=N[row+(x&(DITHER-1))];
        px[p]=(F[i]+z)|(F[i+1]+z)<<8|(F[i+2]+z)<<16|F[i+3]<<24;
      }
    }
    return d;
  }

  // ── The one render path. Preview, thumbnails and export all call this. ──
  // c: target context. w/h: frame size in that context's units.
  // p: placement {img,cx,cy,w,h,rot,fh,fv}. v: effective adjustment values.
  // masks: laid on the developed photo in turn, each with its own adjustments.
  // Order follows a raw converter: noise and haze on the photo itself, then
  // tone and colour, local tone (Lux), detail, and finishing touches last.
  // From the photo to the last mask it all happens on one frame that keeps
  // fractions, and only the finished picture is rounded to a screen's steps.
  // Rounding after each stage, as before, cost a smooth sky a little more of
  // its gradient every time.
  // Zoomed in to look closer, the canvas shows only part of the frame (fvZ times
  // its size, its corner at fvX,fvY). Whatever is sized or placed by the frame —
  // the vignette, the grain, the reach of Clarity, Lux or a lens — works from the
  // whole of it, so the photo looks the same at every zoom.
  let fvZ=1, fvX=0, fvY=0, hazeAir=null;
  function hasDetail(v){return !!(v.texture||v.sharpen||v.sharpness||v._showSharpMask);}
  function isDeveloped(v,p){
    return needsPixelPass(v)||v.lux>0||hasDetail(v)||v.fade>0||!!v.vignette||v.grain>0||
      v.noise>0||v.colorNoise>0||!!v.dehaze||lensShows(v,p);
  }
  // Every stage after the photo's own, on the frame F. from: the frame to start
  // from, when that isn't F itself
  function develop(F,W,H,v,ox,oy,from){
    if(needsPixelPass(v))pixelData(from||F,F,v,W,H);
    else if(from)F.set(from.subarray(0,W*H*4));
    // Lux first: it is a tone map, so detail work should act on its result
    if(v.lux>0)luxData(F,W,H,W*fvZ*0.06,v.lux/100);
    if(hasDetail(v))detailData(F,W,H,v);
    if(v.fade>0||v.vignette)finishData(F,W,H,v,ox,oy);
    if(v.grain>0)grainData(F,W,H,v,ox,oy);
  }
  // The frames being worked on. They are used again for the next render: a new
  // one each time would keep the garbage collector busy
  let workA=null, workB=null, outImg=null;
  function renderBase(c,w,h,p,v){renderPhoto(c,w,h,p,v,null,null);}
  // Everything this big that is kept between renders, given back: an export's
  // frames are larger than the screen's, and a closed editor needs none
  function dropFrames(){
    workA=workB=outImg=blurA=blurB=fineCache=baseCache=preCache=null;
    fpool.length=0;
  }


  // ══ GEOMETRY: perspective and lens distortion ═══
  // Vertical and Horizontal tilt the photo's plane in 3D about its centre, as
  // if the camera had been held level: H = K·R·K⁻¹ with a lens about as wide
  // as a phone's. Distortion bends straight lines back that a wide lens bowed.
  // The result is then zoomed and centred so the frame only ever shows real
  // pixels, like Lightroom's "Constrain crop": the output is the same size as
  // the photo, so crop, zoom and masks all carry on working unchanged.
  // The sliders act on the photo as you see it, even after a quarter turn or
  // a flip, by conjugating with that orientation.
  function mat3mul(A,B){
    const C=new Array(9);
    for(let i=0;i<3;i++)for(let j=0;j<3;j++)C[i*3+j]=A[i*3]*B[j]+A[i*3+1]*B[3+j]+A[i*3+2]*B[6+j];
    return C;
  }
  function mat3inv(m){
    const a=m[0],b=m[1],c=m[2],d=m[3],e=m[4],f=m[5],g=m[6],h=m[7],i=m[8];
    const A=e*i-f*h, B=-(d*i-f*g), C=d*h-e*g, det=a*A+b*B+c*C;
    const k=1/det;
    return [A*k,-(b*i-c*h)*k,(b*f-c*e)*k, B*k,(a*i-c*g)*k,-(a*f-c*d)*k, C*k,-(a*h-b*g)*k,(a*e-b*d)*k];
  }
  function geoActive(v){return !!(v&&(v.persV||v.persH||v.distort));}
  function geoSig(v,o){return geoActive(v)?[v.persV||0,v.persH||0,v.distort||0,o.q&3,o.fh,o.fv].join(','):'';}

  // orient: {q: quarter turns, fh, fv}. W,H: the photo's own pixel size.
  function buildGeo(v,o,W,H){
    if(!geoActive(v))return null;
    const D2R=Math.PI/180, F=0.8*Math.max(W,H);
    const tv=-(v.persV||0)/100*25*D2R, th=(v.persH||0)/100*25*D2R;
    const K=[F,0,0, 0,F,0, 0,0,1], Ki=[1/F,0,0, 0,1/F,0, 0,0,1];
    const Rx=[1,0,0, 0,Math.cos(tv),-Math.sin(tv), 0,Math.sin(tv),Math.cos(tv)];
    const Ry=[Math.cos(th),0,Math.sin(th), 0,1,0, -Math.sin(th),0,Math.cos(th)];
    const Hd=mat3mul(K,mat3mul(Ry,mat3mul(Rx,Ki)));
    // orientation: display = Rot(q·90°)·Flip·source, as drawPlaced applies it
    const q=((o.q||0)%4+4)%4, cs=[1,0,-1,0][q], sn=[0,1,0,-1][q];
    const O=[cs*(o.fh||1),-sn*(o.fv||1),0, sn*(o.fh||1),cs*(o.fv||1),0, 0,0,1];
    const Hs=mat3mul(mat3inv(O),mat3mul(Hd,O));
    const Hi=mat3inv(Hs);
    const Rn=Math.sqrt(W*W+H*H)/2, kap=-(v.distort||0)/100*0.12;
    const g={W,H,Hs,Hi,Rn,kap,z:1,tx:0,ty:0};
    // centre on the middle of the warped photo, then find the largest zoom-out
    // that keeps every edge of the frame on real pixels
    let cx=0,cy=0;
    [[-W/2,-H/2],[W/2,-H/2],[W/2,H/2],[-W/2,H/2]].forEach(([x,y])=>{const p=geoFwd(g,x,y);cx+=p[0]/4;cy+=p[1]/4;});
    g.tx=cx; g.ty=cy;
    const fits=z=>{
      g.z=z;
      for(let k=0;k<=32;k++){
        const t=k/32;
        for(const [x,y] of [[-W/2+W*t,-H/2],[-W/2+W*t,H/2],[-W/2,-H/2+H*t],[W/2,-H/2+H*t]]){
          const s=geoInv(g,x,y);
          if(!(Math.abs(s[0])<=W/2+1e-6&&Math.abs(s[1])<=H/2+1e-6))return false;
        }
      }
      return true;
    };
    let lo=0.02, hi=3;
    if(!fits(lo)){g.z=lo;return g;}
    for(let it=0;it<44;it++){const m=(lo+hi)/2;if(fits(m))lo=m;else hi=m;}
    g.z=lo;
    return g;
  }
  // Output point (centred, photo px) to where it samples the source (centred)
  function geoInv(g,x,y){
    const X=g.z*x+g.tx, Y=g.z*y+g.ty, H=g.Hi;
    const c=H[6]*X+H[7]*Y+H[8];
    let qx=(H[0]*X+H[1]*Y+H[2])/c, qy=(H[3]*X+H[4]*Y+H[5])/c;
    const m=1+g.kap*(qx*qx+qy*qy)/(g.Rn*g.Rn);
    return [qx*m,qy*m];
  }
  // Source point (centred) to the warped plane, before the fit (for setup)
  function geoFwd(g,x,y){
    // undo the lens term by fixed-point iteration (it is small)
    let qx=x, qy=y;
    for(let i=0;i<8;i++){const m=1+g.kap*(qx*qx+qy*qy)/(g.Rn*g.Rn);qx=x/m;qy=y/m;}
    const H=g.Hs, c=H[6]*qx+H[7]*qy+H[8];
    return [(H[0]*qx+H[1]*qy+H[2])/c,(H[3]*qx+H[4]*qy+H[5])/c];
  }
  // Source point (centred) to the output image (centred) — for drawing spots
  function geoToOut(g,x,y){
    const p=geoFwd(g,x,y);
    return [(p[0]-g.tx)/g.z,(p[1]-g.ty)/g.z];
  }

  // Resample a whole image through the warp. src/dst: RGBA arrays of the
  // photo drawn at scale s (w = W*s wide). Bilinear, one division per pixel.
  function warpData(src,dst,w,h,s,g){
    const W=g.W, H=g.H, Hi=g.Hi, R2=1/(g.Rn*g.Rn), kap=g.kap;
    const xmax=w-1, ymax=h-1;
    for(let y=0;y<h;y++){
      const Yc=g.z*((y+0.5)/s-H/2)+g.ty;
      const ax=Hi[0]*g.z/s, bx=Hi[3]*g.z/s, cx=Hi[6]*g.z/s;
      const X0=g.z*(0.5/s-W/2)+g.tx;
      let A=Hi[0]*X0+Hi[1]*Yc+Hi[2], B=Hi[3]*X0+Hi[4]*Yc+Hi[5], C=Hi[6]*X0+Hi[7]*Yc+Hi[8];
      let o=y*w*4;
      for(let x=0;x<w;x++,A+=ax,B+=bx,C+=cx,o+=4){
        let qx=A/C, qy=B/C;
        if(kap){const m=1+kap*(qx*qx+qy*qy)*R2;qx*=m;qy*=m;}
        let sx=(qx+W/2)*s-0.5, sy=(qy+H/2)*s-0.5;
        if(sx<0)sx=0; else if(sx>xmax)sx=xmax;
        if(sy<0)sy=0; else if(sy>ymax)sy=ymax;
        const x0=sx|0, y0=sy|0, x1=x0<xmax?x0+1:x0, y1=y0<ymax?y0+1:y0, fx=sx-x0, fy=sy-y0;
        const i00=(y0*w+x0)*4, i01=(y0*w+x1)*4, i10=(y1*w+x0)*4, i11=(y1*w+x1)*4;
        const w00=(1-fx)*(1-fy), w01=fx*(1-fy), w10=(1-fx)*fy, w11=fx*fy;
        dst[o]  =src[i00]*w00+src[i01]*w01+src[i10]*w10+src[i11]*w11;
        dst[o+1]=src[i00+1]*w00+src[i01+1]*w01+src[i10+1]*w10+src[i11+1]*w11;
        dst[o+2]=src[i00+2]*w00+src[i01+2]*w01+src[i10+2]*w10+src[i11+2]*w11;
        dst[o+3]=255;
      }
    }
  }

  // ── Auto level ──
  // Finds the photo's long straight lines (a horizon, a roofline, a door
  // frame) with a Hough transform near horizontal and near vertical, and
  // returns the turn that levels them. Short texture edges (grass, leaves)
  // vote all over the place and cancel out; long lines make sharp peaks.
  function autoLevelAngle(img){
    const iw=img.naturalWidth||img.width, ih=img.naturalHeight||img.height;
    const k=Math.min(1,640/Math.max(iw,ih)), w=Math.max(8,Math.round(iw*k)), h=Math.max(8,Math.round(ih*k));
    const cv=newCanvas(w,h), g=cv.getContext('2d',RF);
    g.drawImage(img,0,0,w,h);
    const d=g.getImageData(0,0,w,h).data, L=new Float32Array(w*h);
    for(let i=0,p=0;p<w*h;i+=4,p++)L[p]=0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2];
    const MAXA=20, STEP=0.25, NA=Math.round(2*MAXA/STEP)+1;
    const diag=Math.ceil(Math.sqrt(w*w+h*h)), NR=2*diag+1;
    const accH=new Float32Array(NA*NR), accV=new Float32Array(NA*NR);
    // edge strength everywhere; the bar is the strongest 15% of the photo's
    // edges, never below a clear step (taking the percentile of only the
    // strong edges, as before, threw away most of a lone horizon)
    const GX=new Float32Array(w*h), GY=new Float32Array(w*h), hist=new Uint32Array(2048);
    let n=0;
    for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
      const p=y*w+x;
      const gx=(L[p-w+1]+2*L[p+1]+L[p+w+1])-(L[p-w-1]+2*L[p-1]+L[p+w-1]);
      const gy=(L[p+w-1]+2*L[p+w]+L[p+w+1])-(L[p-w-1]+2*L[p-w]+L[p-w+1]);
      GX[p]=gx; GY[p]=gy; hist[Math.min(2047,(Math.abs(gx)+Math.abs(gy))|0)]++; n++;
    }
    let want=n*0.15, thr=2047;
    for(;thr>0;thr--){want-=hist[thr];if(want<=0)break;}
    thr=Math.max(60,thr);
    let strong=0; for(let t=thr;t<2048;t++)strong+=hist[t];
    if(strong<50)return null;
    const cxp=w/2, cyp=h/2, D2R=Math.PI/180;
    const cosT=new Float32Array(NA), sinT=new Float32Array(NA);
    for(let a=0;a<NA;a++){const t=(-MAXA+a*STEP)*D2R;cosT[a]=Math.cos(t);sinT[a]=Math.sin(t);}
    for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
      const p=y*w+x, gx=GX[p], gy=GY[p];
      const m=Math.abs(gx)+Math.abs(gy);
      if(m<thr)continue;
      // the edge runs at right angles to its gradient
      let dir=Math.atan2(gy,gx)/D2R+90; dir=((dir%180)+180)%180;
      const X=x-cxp, Y=y-cyp;
      let dh=dir>90?dir-180:dir;          // tilt from horizontal (clockwise +)
      let dv=dir-90;                      // tilt from vertical
      if(Math.abs(dh)<=MAXA){
        const a0=Math.max(0,Math.round((dh+MAXA)/STEP)-8), a1=Math.min(NA-1,a0+16);
        for(let a=a0;a<=a1;a++){const r=Math.round(-X*sinT[a]+Y*cosT[a])+diag;accH[a*NR+r]+=1;}
      }else if(Math.abs(dv)<=MAXA){
        const a0=Math.max(0,Math.round((dv+MAXA)/STEP)-8), a1=Math.min(NA-1,a0+16);
        for(let a=a0;a<=a1;a++){const r=Math.round(X*cosT[a]+Y*sinT[a])+diag;accV[a*NR+r]+=1;}
      }
    }
    // strongest lines in each family, with neighbours suppressed
    const peaks=(acc,sign,minLen)=>{
      const out=[];
      for(let n=0;n<6;n++){
        let best=0,bi=-1;
        for(let i=0;i<acc.length;i++)if(acc[i]>best){best=acc[i];bi=i;}
        if(bi<0||best<minLen)break;
        const a=(bi/NR)|0, r=bi%NR;
        out.push({ang:sign*(-MAXA+a*STEP),votes:best});
        for(let da=-12;da<=12;da++)for(let dr=-6;dr<=6;dr++){
          const aa=a+da, rr=r+dr; if(aa>=0&&aa<NA&&rr>=0&&rr<NR)acc[aa*NR+rr]=0;
        }
      }
      return out;
    };
    // both families measure clockwise tilt the same way
    const lines=peaks(accH,1,w*0.14).concat(peaks(accV,1,h*0.14));
    if(!lines.length)return null;
    // weighted median of the tilts
    lines.sort((a,b)=>a.ang-b.ang);
    const tot=lines.reduce((s,l)=>s+l.votes,0);
    let acc=0, med=lines[0].ang;
    for(const l of lines){acc+=l.votes;if(acc>=tot/2){med=l.ang;break;}}
    return {angle:-med, lines:lines.length};
  }

  // ══ REMOVE · HEAL · CLONE ════════════════════
  // Spots are painted strokes stored in the photo's OWN coordinates (0..1 of
  // the original image), so they stay on their subject through any crop,
  // zoom, rotation or perspective change, and they are applied to the photo
  // itself before anything else, the way Lightroom orders them.
  //   Remove — content-aware fill: PatchMatch synthesis (Barnes et al.)
  //            rebuilds the area from patches found elsewhere in the photo.
  //   Heal   — copies a nearby area that matches the surroundings, then
  //            corrects its colour and brightness with a smooth membrane so
  //            the edges vanish.
  //   Clone  — copies a nearby area exactly, with a soft edge.
  // A Remove made by tapping an object keeps the object's outline instead of a
  // stroke: rings of points in the same coordinates, as whole numbers of
  // 0..10000 to stay small. pts is then just where its pin goes, and size
  // half its longer side.
  // Each spot is analysed once, at a resolution chosen for its size, into an
  // offset field (where every pixel copies from) plus a correction. Those are
  // resolution-independent, so the small preview and the full-size export
  // use the same analysis and match exactly in structure.

  function spotGeom(spot,W,H){
    const m=Math.min(W,H), r=Math.max(0.75,(spot.size||0.03)*m);
    const rim=Math.max(0.8,r*0.9*(spot.feather==null?40:spot.feather)/100);
    const pts=(spot.pts||[]).map(p=>[p[0]*W,p[1]*H]);
    let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
    if(spot.rings){
      // feather here softens the edge, not a share of the whole object
      const soft=Math.max(0.8,Math.min(r,m*0.02)*0.9*(spot.feather==null?40:spot.feather)/100);
      const rings=spot.rings.map(a=>a.map((v,i)=>v/10000*(i&1?H:W)));
      rings.forEach(a=>{for(let i=0;i<a.length;i+=2){x0=Math.min(x0,a[i]);y0=Math.min(y0,a[i+1]);x1=Math.max(x1,a[i]);y1=Math.max(y1,a[i+1]);}});
      return {pts,rings,r,rim:soft,x0:x0-soft,y0:y0-soft,x1:x1+soft,y1:y1+soft,W,H};
    }
    pts.forEach(p=>{x0=Math.min(x0,p[0]);y0=Math.min(y0,p[1]);x1=Math.max(x1,p[0]);y1=Math.max(y1,p[1]);});
    const pad=r+rim;
    return {pts,r,rim,x0:x0-pad,y0:y0-pad,x1:x1+pad,y1:y1+pad,W,H};
  }
  // distance from (x,y) to a polyline, in the same units
  function distPoly(x,y,pts){
    let best=Infinity;
    if(pts.length===1)return Math.hypot(x-pts[0][0],y-pts[0][1]);
    for(let i=0;i<pts.length-1;i++){
      const ax=pts[i][0], ay=pts[i][1], bx=pts[i+1][0]-ax, by=pts[i+1][1]-ay;
      const L=bx*bx+by*by;
      let t=L>0?((x-ax)*bx+(y-ay)*by)/L:0; t=t<0?0:t>1?1:t;
      const dx=x-ax-bx*t, dy=y-ay-by*t, d=dx*dx+dy*dy;
      if(d<best)best=d;
    }
    return Math.sqrt(best);
  }
  // distance from (x,y) to an outline made of rings: 0 anywhere inside it
  function distRings(x,y,rings){
    let best=Infinity, inside=false;
    for(const a of rings){
      let ax=a[a.length-2], ay=a[a.length-1];
      for(let i=0;i<a.length;i+=2){
        const px=a[i], py=a[i+1], bx=px-ax, by=py-ay;
        if((ay>y)!==(py>y)&&x<bx*(y-ay)/by+ax)inside=!inside;
        const L=bx*bx+by*by;
        let t=L>0?((x-ax)*bx+(y-ay)*by)/L:0; t=t<0?0:t>1?1:t;
        const dx=x-ax-bx*t, dy=y-ay-by*t, d=dx*dx+dy*dy;
        if(d<best)best=d;
        ax=px; ay=py;
      }
    }
    return inside?0:Math.sqrt(best);
  }

  // A crop of the photo at working scale ws, with earlier spots already
  // applied, so spots build on each other the way they were painted.
  // Pixel (i,j) of the crop sits at original px ((cx0+i+0.5)/ws, (cy0+j+0.5)/ws).
  function analysisCrop(item,spots,idx,cx0,cy0,cw,ch,ws){
    const img=item.img, cv=newCanvas(cw,ch), g=cv.getContext('2d',RF);
    g.imageSmoothingQuality='high';
    g.drawImage(img,cx0/ws,cy0/ws,cw/ws,ch/ws,0,0,cw,ch);
    const d=g.getImageData(0,0,cw,ch).data;
    const tgt={d,w:cw,h:ch,s:ws,ox:cx0/ws,oy:cy0/ws};
    for(let i=0;i<idx;i++){
      const R=spotResult(item,spots,i,true);
      if(R)renderSpot(tgt,spots[i],R);
    }
    return tgt;
  }

  // Bilinear read from an RGBA array at continuous pixel coordinates
  function sampleRGB(d,w,h,x,y,out){
    if(x<0)x=0; else if(x>w-1)x=w-1;
    if(y<0)y=0; else if(y>h-1)y=h-1;
    const x0=x|0, y0=y|0, x1=x0<w-1?x0+1:x0, y1=y0<h-1?y0+1:y0, fx=x-x0, fy=y-y0;
    const i00=(y0*w+x0)*4, i01=(y0*w+x1)*4, i10=(y1*w+x0)*4, i11=(y1*w+x1)*4;
    const a=(1-fx)*(1-fy), b=fx*(1-fy), c=(1-fx)*fy, e=fx*fy;
    out[0]=d[i00]*a+d[i01]*b+d[i10]*c+d[i11]*e;
    out[1]=d[i00+1]*a+d[i01+1]*b+d[i10+1]*c+d[i11+1]*e;
    out[2]=d[i00+2]*a+d[i01+2]*b+d[i10+2]*c+d[i11+2]*e;
  }

  // Smoothly fill a region from values known around it: pull-push over a
  // pyramid gives a good first guess anywhere, then relaxation irons out its
  // blockiness. The result is close to the harmonic (membrane) solution.
  function membraneFill(w,h,known,vals,need){
    const lv=[{w,h,v:Float32Array.from(vals),k:Float32Array.from(known)}];
    while(lv[lv.length-1].w>1||lv[lv.length-1].h>1){
      const L=lv[lv.length-1], w2=Math.ceil(L.w/2), h2=Math.ceil(L.h/2);
      const v=new Float32Array(w2*h2*3), k=new Float32Array(w2*h2);
      for(let y=0;y<L.h;y++)for(let x=0;x<L.w;x++){
        const p=y*L.w+x, q=(y>>1)*w2+(x>>1), kw=L.k[p];
        if(!kw)continue;
        k[q]+=kw; v[q*3]+=L.v[p*3]*kw; v[q*3+1]+=L.v[p*3+1]*kw; v[q*3+2]+=L.v[p*3+2]*kw;
      }
      for(let q=0;q<w2*h2;q++){if(k[q]>0){v[q*3]/=k[q];v[q*3+1]/=k[q];v[q*3+2]/=k[q];k[q]=Math.min(1,k[q]);}}
      lv.push({w:w2,h:h2,v,k});
      if(lv.length>16)break;
    }
    for(let li=lv.length-2;li>=0;li--){
      const L=lv[li], P=lv[li+1];
      for(let y=0;y<L.h;y++){
        let gy=(y+0.5)/2-0.5; if(gy<0)gy=0; if(gy>P.h-1)gy=P.h-1;
        const y0=gy|0, y1=y0<P.h-1?y0+1:y0, fy=gy-y0;
        for(let x=0;x<L.w;x++){
          const p=y*L.w+x, kw=L.k[p];
          if(kw>=1)continue;
          let gx=(x+0.5)/2-0.5; if(gx<0)gx=0; if(gx>P.w-1)gx=P.w-1;
          const x0=gx|0, x1=x0<P.w-1?x0+1:x0, fx=gx-x0;
          for(let c=0;c<3;c++){
            const u=(P.v[(y0*P.w+x0)*3+c]*(1-fx)+P.v[(y0*P.w+x1)*3+c]*fx)*(1-fy)+
                    (P.v[(y1*P.w+x0)*3+c]*(1-fx)+P.v[(y1*P.w+x1)*3+c]*fx)*fy;
            L.v[p*3+c]=L.v[p*3+c]*kw+u*(1-kw);
          }
        }
      }
    }
    const v=lv[0].v;
    for(let it=0;it<30;it++){
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const p=y*w+x;
        if(known[p]||!need[p])continue;
        let n=0,a=0,b=0,c=0;
        if(x>0){const q=(p-1)*3;a+=v[q];b+=v[q+1];c+=v[q+2];n++;}
        if(x<w-1){const q=(p+1)*3;a+=v[q];b+=v[q+1];c+=v[q+2];n++;}
        if(y>0){const q=(p-w)*3;a+=v[q];b+=v[q+1];c+=v[q+2];n++;}
        if(y<h-1){const q=(p+w)*3;a+=v[q];b+=v[q+1];c+=v[q+2];n++;}
        v[p*3]=a/n; v[p*3+1]=b/n; v[p*3+2]=c/n;
      }
    }
    return v;
  }

  // ── PatchMatch inpainting ──
  // Self-contained (no outside references), so it can also run in a worker.
  // job: {w,h,data:RGBA, hole:Uint8Array, seed}. Returns, for every pixel
  // within 3px of the hole, the offset of the patch it copies from.
  function inpaintNNF(job){
    const PR=3, W0=job.w, H0=job.h;
    let seed=(job.seed>>>0)||0x9e3779b9;
    const rnd=()=>{seed^=seed<<13;seed>>>=0;seed^=seed>>>17;seed^=seed<<5;seed>>>=0;return seed/4294967296;};
    const levels=[];
    {
      const im=new Float32Array(W0*H0*3);
      for(let p=0;p<W0*H0;p++){im[p*3]=job.data[p*4];im[p*3+1]=job.data[p*4+1];im[p*3+2]=job.data[p*4+2];}
      levels.push({w:W0,h:H0,img:im,hole:job.hole});
    }
    while(levels.length<7){
      const L=levels[levels.length-1];
      let hc=0; for(let i=0;i<L.w*L.h;i++)hc+=L.hole[i];
      if(Math.min(L.w,L.h)<6*PR||hc<=(2*PR+1)*(2*PR+1)*2)break;
      const w2=Math.ceil(L.w/2), h2=Math.ceil(L.h/2);
      const im=new Float32Array(w2*h2*3), cnt=new Float32Array(w2*h2), ho=new Uint8Array(w2*h2);
      for(let y=0;y<L.h;y++)for(let x=0;x<L.w;x++){
        const p=y*L.w+x; if(L.hole[p])continue;
        const q=(y>>1)*w2+(x>>1);
        im[q*3]+=L.img[p*3]; im[q*3+1]+=L.img[p*3+1]; im[q*3+2]+=L.img[p*3+2]; cnt[q]++;
      }
      for(let q=0;q<w2*h2;q++){
        if(cnt[q]){im[q*3]/=cnt[q];im[q*3+1]/=cnt[q];im[q*3+2]/=cnt[q];}else ho[q]=1;
      }
      levels.push({w:w2,h:h2,img:im,hole:ho});
    }
    let prev=null;
    for(let li=levels.length-1;li>=0;li--){
      const {w,h,img,hole}=levels[li];
      // summed-area table of the hole, to test patches in O(1)
      const S=new Int32Array((w+1)*(h+1));
      for(let y=0;y<h;y++){let row=0;for(let x=0;x<w;x++){row+=hole[y*w+x];S[(y+1)*(w+1)+x+1]=S[y*(w+1)+x+1]+row;}}
      const boxSum=(x0,y0,x1,y1)=>S[(y1+1)*(w+1)+x1+1]-S[y0*(w+1)+x1+1]-S[(y1+1)*(w+1)+x0]+S[y0*(w+1)+x0];
      const valid=new Uint8Array(w*h), vlist=[];
      for(let y=PR;y<h-PR;y++)for(let x=PR;x<w-PR;x++)
        if(!boxSum(x-PR,y-PR,x+PR,y+PR)){valid[y*w+x]=1;vlist.push(y*w+x);}
      const tlist=[], isT=new Uint8Array(w*h);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        if(boxSum(Math.max(0,x-PR),Math.max(0,y-PR),Math.min(w-1,x+PR),Math.min(h-1,y+PR))){isT[y*w+x]=1;tlist.push(y*w+x);}
      }
      if(!vlist.length||!tlist.length)return null;
      const cur=Float32Array.from(img);
      if(!prev){
        // onion-peel: fill the hole inwards from its edge with neighbour averages
        const filled=Uint8Array.from(hole,v=>v?0:1);
        let left=0; for(let i=0;i<w*h;i++)if(!filled[i])left++;
        let guard=0;
        while(left>0&&guard++<w+h){
          const add=[];
          for(let y=0;y<h;y++)for(let x=0;x<w;x++){
            const p=y*w+x; if(filled[p])continue;
            let n=0,a=0,b=0,c=0;
            for(const q of [x>0?p-1:-1,x<w-1?p+1:-1,y>0?p-w:-1,y<h-1?p+w:-1])
              if(q>=0&&filled[q]){a+=cur[q*3];b+=cur[q*3+1];c+=cur[q*3+2];n++;}
            if(n)add.push([p,a/n,b/n,c/n]);
          }
          if(!add.length)break;
          for(const [p,a,b,c] of add){cur[p*3]=a;cur[p*3+1]=b;cur[p*3+2]=c;filled[p]=1;left--;}
        }
      }else{
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){
          const p=y*w+x; if(!hole[p])continue;
          let gx=(x+0.5)/2-0.5, gy=(y+0.5)/2-0.5;
          gx=gx<0?0:gx>prev.w-1?prev.w-1:gx; gy=gy<0?0:gy>prev.h-1?prev.h-1:gy;
          const x0=gx|0, y0=gy|0, x1=x0<prev.w-1?x0+1:x0, y1=y0<prev.h-1?y0+1:y0, fx=gx-x0, fy=gy-y0;
          for(let c=0;c<3;c++){
            const P=prev.cur;
            cur[p*3+c]=(P[(y0*prev.w+x0)*3+c]*(1-fx)+P[(y0*prev.w+x1)*3+c]*fx)*(1-fy)+
                       (P[(y1*prev.w+x0)*3+c]*(1-fx)+P[(y1*prev.w+x1)*3+c]*fx)*fy;
          }
        }
      }
      const nx=new Int32Array(w*h), ny=new Int32Array(w*h), nd=new Float32Array(w*h);
      const dist=(tx,ty,sx,sy,cap)=>{
        let s=0;
        for(let dy=-PR;dy<=PR;dy++){
          const yy=ty+dy; if(yy<0||yy>=h)continue;
          const tr=yy*w, sr=(sy+dy)*w;
          for(let dx=-PR;dx<=PR;dx++){
            const xx=tx+dx; if(xx<0||xx>=w)continue;
            const a=(tr+xx)*3, b=(sr+sx+dx)*3;
            const e0=cur[a]-cur[b], e1=cur[a+1]-cur[b+1], e2=cur[a+2]-cur[b+2];
            s+=e0*e0+e1*e1+e2*e2;
          }
          if(s>=cap)return s;
        }
        return s;
      };
      const randValid=()=>vlist[(rnd()*vlist.length)|0];
      for(const t of tlist){
        const x=t%w, y=(t/w)|0;
        let s=-1;
        if(prev){
          const px=Math.min(prev.w-1,x>>1), py=Math.min(prev.h-1,y>>1), pq=py*prev.w+px;
          if(prev.isT[pq]){
            const sx=Math.min(w-1-PR,Math.max(PR,prev.nx[pq]*2+(x&1))), sy=Math.min(h-1-PR,Math.max(PR,prev.ny[pq]*2+(y&1)));
            if(valid[sy*w+sx])s=sy*w+sx;
          }
        }
        if(s<0)s=randValid();
        nx[t]=s%w; ny[t]=(s/w)|0;
        nd[t]=dist(x,y,nx[t],ny[t],Infinity);
      }
      const iters=li===0?3:(li===levels.length-1?7:4);
      const R0=Math.max(w,h);
      for(let it=0;it<iters;it++){
        for(const t of tlist){const x=t%w,y=(t/w)|0;nd[t]=dist(x,y,nx[t],ny[t],Infinity);}
        for(let pass=0;pass<2;pass++){
          const dir=pass?-1:1;
          for(let k=0;k<tlist.length;k++){
            const t=pass?tlist[tlist.length-1-k]:tlist[k];
            const x=t%w, y=(t/w)|0;
            let bx=nx[t], by=ny[t], bd=nd[t];
            const tryS=(sx,sy)=>{
              if(sx<PR||sy<PR||sx>=w-PR||sy>=h-PR)return;
              if(!valid[sy*w+sx]||(sx===bx&&sy===by))return;
              const dd=dist(x,y,sx,sy,bd);
              if(dd<bd){bd=dd;bx=sx;by=sy;}
            };
            const xn=x-dir, yn=y-dir;
            if(xn>=0&&xn<w&&isT[y*w+xn])tryS(nx[y*w+xn]+dir,ny[y*w+xn]);
            if(yn>=0&&yn<h&&isT[yn*w+x])tryS(nx[yn*w+x],ny[yn*w+x]+dir);
            for(let R=R0;R>=1;R*=0.5)
              tryS(bx+Math.round((rnd()*2-1)*R),by+Math.round((rnd()*2-1)*R));
            nx[t]=bx; ny[t]=by; nd[t]=bd;
          }
        }
        // vote: every hole pixel becomes the weighted mean of what the patches
        // covering it propose, better matches counting for more
        let mean=0; for(const t of tlist)mean+=nd[t]; mean=mean/tlist.length+1;
        const acc=new Float32Array(w*h*3), wt=new Float32Array(w*h);
        for(const t of tlist){
          const x=t%w, y=(t/w)|0, sx=nx[t], sy=ny[t];
          const wv=Math.exp(-nd[t]/(2*mean));
          for(let dy=-PR;dy<=PR;dy++){
            const yy=y+dy; if(yy<0||yy>=h)continue;
            for(let dx=-PR;dx<=PR;dx++){
              const xx=x+dx; if(xx<0||xx>=w)continue;
              const p=yy*w+xx; if(!hole[p])continue;
              const q=((sy+dy)*w+sx+dx)*3;
              acc[p*3]+=img[q]*wv; acc[p*3+1]+=img[q+1]*wv; acc[p*3+2]+=img[q+2]*wv; wt[p]+=wv;
            }
          }
        }
        for(let p=0;p<w*h;p++)if(hole[p]&&wt[p]>0){
          cur[p*3]=acc[p*3]/wt[p]; cur[p*3+1]=acc[p*3+1]/wt[p]; cur[p*3+2]=acc[p*3+2]/wt[p];
        }
      }
      prev={w,h,cur,nx,ny,isT};
    }
    const n=W0*H0, offX=new Int16Array(n), offY=new Int16Array(n), tm=new Uint8Array(n);
    for(let t=0;t<n;t++)if(prev.isT[t]){offX[t]=prev.nx[t]-t%W0;offY[t]=prev.ny[t]-((t/W0)|0);tm[t]=1;}
    return {offX,offY,tm};
  }

  // ── Running PatchMatch off the main thread ──
  let healWorker=null, healWorkerOK=true, healJobs=new Map(), healJobSeq=0;
  function runInpaint(job){
    return new Promise(resolve=>{
      if(healWorkerOK&&typeof Worker!=='undefined'&&typeof Blob!=='undefined'&&typeof URL!=='undefined'){
        try{
          if(!healWorker){
            const src='self.onmessage=function(e){var r=null;try{r=('+inpaintNNF.toString()+')(e.data.job);}catch(err){}'+
              'self.postMessage({id:e.data.id,r:r},r?[r.offX.buffer,r.offY.buffer,r.tm.buffer]:[]);};';
            healWorker=new Worker(URL.createObjectURL(new Blob([src],{type:'text/javascript'})));
            healWorker.onmessage=e=>{const f=healJobs.get(e.data.id);healJobs.delete(e.data.id);if(f)f(e.data.r);};
            healWorker.onerror=()=>{healWorkerOK=false;
              const pend=[...healJobs.values()];healJobs.clear();pend.forEach(f=>f(undefined));};
          }
          const id=++healJobSeq;
          healJobs.set(id,r=>{ if(r===undefined)resolve(inpaintNNF(job)); else resolve(r); });
          healWorker.postMessage({id,job});
          return;
        }catch(e){healWorkerOK=false;}
      }
      // no worker (blocked, or a test): run here, after the current frame
      setTimeout(()=>resolve(inpaintNNF(job)),0);
    });
  }

  // ── Analysis of one spot ──
  // Returns its result, or null while a Remove is still being worked out
  // (then the spot simply isn't drawn yet, and a redraw follows when ready).
  const HEAL_BUDGET=26000;          // hole pixels PatchMatch works on
  function spotResult(item,spots,idx,noStart){
    const spot=spots[idx], img=item.img;
    const W=img.naturalWidth||img.width, H=img.naturalHeight||img.height;
    const done=item._spotDone||(item._spotDone=new Set()), shown=item._spotShown||(item._spotShown=new Map());
    // one spot as the ones after it see it. One the AI fills changes as its
    // fills come in, so which it shows is part of it
    const sigOf=o=>o.id+':'+o.v+':'+o.mode+':'+(o.seed||0)+':'+JSON.stringify(o.src||null)+':'+(o.opacity==null?100:o.opacity)+(o.ai?'~'+(shown.get(o.id)||0):'');
    const show=R=>{shown.set(spot.id,R.uid);done.add(sigOf(spot));return R;};
    if(spot.ai&&spot.mode==='remove'){
      const R=fillResult(item,spots,idx,noStart);
      if(R)return show(R);
      if(R===null)return null;
    }
    const G=spotGeom(spot,W,H);
    const rOut=G.r+G.rim;
    const areaOrig=Math.max(1,(G.x1-G.x0)*(G.y1-G.y0));
    // working scale: enough pixels across the spot to work with, no more
    let ws=Math.min(1,Math.max(Math.min(1,1024/Math.max(W,H)),9/rOut));
    const budget=spot.mode==='remove'?HEAL_BUDGET*1.6:40000;
    ws=Math.min(ws,Math.sqrt(budget/areaOrig));
    ws=Math.max(ws,0.02);
    // the crop analysed: the spot plus room to find a source
    const ext=Math.max(G.x1-G.x0,G.y1-G.y0);
    const pad=spot.mode==='remove'?Math.max(ext*0.9,28/ws):Math.min(8*rOut+ext*0.25,0.4*Math.max(W,H));
    const cx0=Math.max(0,Math.floor((G.x0-pad)*ws)), cy0=Math.max(0,Math.floor((G.y0-pad)*ws));
    const cx1=Math.min(Math.round(W*ws),Math.ceil((G.x1+pad)*ws)), cy1=Math.min(Math.round(H*ws),Math.ceil((G.y1+pad)*ws));
    // Earlier spots that overlap this one's crop are part of what it analyses,
    // so they are part of its identity — and so is whether each was finished
    // at the time, so a Remove that completes later triggers a re-analysis.
    const deps=spots.slice(0,idx).filter(o=>{const g=spotGeom(o,W,H);return g.x1*ws>cx0&&g.x0*ws<cx1&&g.y1*ws>cy0&&g.y0*ws<cy1;}).map(sigOf);
    const key=[spot.id,spot.v,spot.mode,spot.seed||0,JSON.stringify(spot.src||null),spot.size,spot.feather,W,H,cx0,cy0,cx1,cy1,deps.join(',')].join('|');
    const depState=deps.map(k=>done.has(k)?1:0).join('');
    const cache=item._healCache||(item._healCache=new Map());
    const hit=cache.get(key);
    if(hit&&hit.depState===depState)return hit.ready?show(hit.R):null;
    if(hit&&!hit.ready)return null;      // still working; the redraw that follows re-checks
    if(noStart)return null;
    const cw=cx1-cx0, ch=cy1-cy0;
    if(cw<4||ch<4)return null;
    const tgt=analysisCrop(item,spots,idx,cx0,cy0,cw,ch,ws);
    // the spot's grid, inside the crop
    const bx=Math.max(cx0,Math.floor(G.x0*ws)), by=Math.max(cy0,Math.floor(G.y0*ws));
    const bw=Math.min(cx1,Math.ceil(G.x1*ws))-bx, bh=Math.min(cy1,Math.ceil(G.y1*ws))-by;
    if(bw<1||bh<1)return null;
    const n=bw*bh, alpha=new Float32Array(n), fill=new Uint8Array(n), ring=new Uint8Array(n);
    const ringW=Math.max(2/ws,G.rings?Math.min(G.r*0.15,Math.max(W,H)*0.012):G.r*0.15);
    let nFill=0;
    for(let j=0;j<bh;j++)for(let i=0;i<bw;i++){
      const X=(bx+i+0.5)/ws, Y=(by+j+0.5)/ws, d=G.rings?G.r+distRings(X,Y,G.rings):distPoly(X,Y,G.pts), p=j*bw+i;
      if(d<=G.r)alpha[p]=1;
      else if(d<rOut)alpha[p]=1-smooth((d-G.r)/G.rim);
      if(d<rOut){fill[p]=1;nFill++;}
      else if(d<rOut+ringW)ring[p]=1;
    }
    const gx0=bx-cx0, gy0=by-cy0;          // grid origin within the crop
    const R={uid:++healSeq,ws,bx,by,bw,bh,alpha,off:null,offX:null,offY:null,corr:null,
             srcRect:[cx0/ws,cy0/ws,cx1/ws,cy1/ws]};
    const px=[0,0,0], qx=[0,0,0];
    // colour mismatch on the ring between each pixel and what it would copy,
    // spread smoothly over the spot
    const correction=(offAt)=>{
      const known=new Uint8Array(n), vals=new Float32Array(n*3);
      for(let p=0;p<n;p++){
        if(!ring[p])continue;
        const o=offAt(p); if(!o)continue;
        const i=p%bw+gx0, j=((p/bw)|0)+gy0;
        sampleRGB(tgt.d,cw,ch,i,j,px); sampleRGB(tgt.d,cw,ch,i+o[0]*ws,j+o[1]*ws,qx);
        known[p]=1; vals[p*3]=px[0]-qx[0]; vals[p*3+1]=px[1]-qx[1]; vals[p*3+2]=px[2]-qx[2];
      }
      return membraneFill(bw,bh,known,vals,fill);
    };
    const finish=()=>{cache.set(key,{ready:true,R,depState});
      if(cache.size>60)cache.delete(cache.keys().next().value);return show(R);};

    if(spot.mode!=='remove'||nFill===0){
      let off=spot.src?[spot.src[0]*W,spot.src[1]*H]:autoSource(tgt,R,fill,ring,gx0,gy0,rOut*ws,spot.seed||0);
      if(!off)off=[rOut*2.4,0];
      R.off=off;
      R.srcRect=[G.x0+off[0],G.y0+off[1],G.x1+off[0],G.y1+off[1]];
      if(spot.mode==='heal')R.corr=correction(()=>off);
      return finish();
    }
    // Remove: PatchMatch over the crop, off the main thread
    const hole=new Uint8Array(cw*ch);
    for(let p=0;p<n;p++)if(fill[p])hole[(((p/bw)|0)+gy0)*cw+p%bw+gx0]=1;
    const job={w:cw,h:ch,data:new Uint8ClampedArray(tgt.d),hole,seed:(spot.seed||0)*2654435761+7};
    const entry={ready:false,R:null,depState};
    entry.promise=runInpaint(job).then(res=>{
      if(!res){
        // nothing usable to copy from: fall back to healing
        const off=autoSource(tgt,R,fill,ring,gx0,gy0,rOut*ws,0)||[rOut*2.4,0];
        R.off=off; R.corr=correction(()=>off);
        R.srcRect=[G.x0+off[0],G.y0+off[1],G.x1+off[0],G.y1+off[1]];
      }else{
        R.offX=new Float32Array(n); R.offY=new Float32Array(n);
        const has=new Uint8Array(n);
        for(let p=0;p<n;p++){
          const q=(((p/bw)|0)+gy0)*cw+p%bw+gx0;
          if(res.tm[q]){R.offX[p]=res.offX[q]/ws;R.offY[p]=res.offY[q]/ws;has[p]=1;}
        }
        // pixels the fill reaches but PatchMatch did not cover borrow a neighbour's offset
        for(let p=0;p<n;p++)if(fill[p]&&!has[p]){
          let best=-1,bd=Infinity; const i=p%bw, j=(p/bw)|0;
          for(let q=0;q<n;q++)if(has[q]){const d=(q%bw-i)**2+(((q/bw)|0)-j)**2;if(d<bd){bd=d;best=q;}}
          if(best>=0){R.offX[p]=R.offX[best];R.offY[p]=R.offY[best];}
        }
        R.corr=correction(p=>has[p]?[R.offX[p],R.offY[p]]:null);
      }
      entry.ready=true; entry.R=R;
      if(!spot.ai)show(R);          // or else drawing it says which of its fills it shows
      if(typeof onHealReady==='function')onHealReady();
      return R;
    });
    cache.set(key,entry);
    return null;
  }
  let healSeq=0, onHealReady=null;

  // All Removes for a photo finished (used before export)
  function healSettled(item,spots){
    const ps=[];
    if(item&&item._healCache)item._healCache.forEach(e=>{if(!e.ready&&e.promise)ps.push(e.promise);});
    return Promise.all(ps);
  }

  // Search around the spot for the area whose border best matches the
  // spot's own border, skipping any that overlap the spot or the edge.
  // seed picks the next-best distinct candidate ("try another source").
  function autoSource(tgt,R,fill,ring,gx0,gy0,rW,seedIdx){
    const {d,w,h}=tgt, bw=R.bw, bh=R.bh, ws=R.ws;
    const ringPts=[], fillPts=[];
    for(let p=0;p<bw*bh;p++){
      if(ring[p])ringPts.push(p%bw+gx0,((p/bw)|0)+gy0);
      else if(fill[p]&&(p%3===0))fillPts.push(p%bw+gx0,((p/bw)|0)+gy0);
    }
    if(!ringPts.length)return null;
    const inFill=(x,y)=>{const i=x-gx0, j=y-gy0;return i>=0&&j>=0&&i<bw&&j<bh&&fill[j*bw+i];};
    const score=(ox,oy)=>{
      for(let k=0;k<fillPts.length;k+=2){
        const x=fillPts[k]+ox, y=fillPts[k+1]+oy;
        if(x<0||y<0||x>=w||y>=h||inFill(x,y))return Infinity;
      }
      let s=0,n=0;
      for(let k=0;k<ringPts.length;k+=2){
        const x=ringPts[k], y=ringPts[k+1], sx=x+ox, sy=y+oy;
        if(sx<0||sy<0||sx>=w||sy>=h)return Infinity;
        if(inFill(sx,sy))continue;
        const a=(y*w+x)*4, b=(sy*w+sx)*4;
        const e0=d[a]-d[b], e1=d[a+1]-d[b+1], e2=d[a+2]-d[b+2];
        s+=e0*e0+e1*e1+e2*e2; n++;
      }
      if(n<ringPts.length/4)return Infinity;
      return s/n*(1+0.04*Math.hypot(ox,oy)/Math.max(1,rW));
    };
    const cands=[];
    [2.1,2.8,3.8,5.2,7].forEach((m,mi)=>{
      for(let a=0;a<24;a++){
        const ang=(a+mi*0.5)*Math.PI/12;
        const ox=Math.round(Math.cos(ang)*m*rW), oy=Math.round(Math.sin(ang)*m*rW);
        const sc=score(ox,oy);
        if(isFinite(sc))cands.push({ox,oy,sc,ang});
      }
    });
    if(!cands.length)return null;
    cands.sort((a,b)=>a.sc-b.sc);
    // distinct choices, at least 40° apart, for "try another source"
    const picks=[];
    for(const c of cands){
      if(picks.every(p=>{let da=Math.abs(p.ang-c.ang)%(2*Math.PI);if(da>Math.PI)da=2*Math.PI-da;return da>0.7;}))picks.push(c);
      if(picks.length>=6)break;
    }
    let best=picks[seedIdx%picks.length];
    // polish to the pixel
    for(let it=0;it<3;it++){
      let moved=false;
      for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
        if(!dx&&!dy)continue;
        const sc=score(best.ox+dx,best.oy+dy);
        if(sc<best.sc){best={ox:best.ox+dx,oy:best.oy+dy,sc,ang:best.ang};moved=true;}
      }
      if(!moved)break;
    }
    return [best.ox/ws,best.oy/ws];
  }

  // ── Drawing a spot into an image at any scale ──
  // tgt: {d,w,h,s,ox,oy}: pixel (x,y) of d sits at original px
  // (ox+(x+0.5)/s, oy+(y+0.5)/s). Reads go to a snapshot, so a spot copies
  // from the photo as it was before this spot, never from itself.
  function renderSpot(tgt,spot,R){
    const {d,w,h,s,ox,oy}=tgt;
    const op=(spot.opacity==null?100:spot.opacity)/100;
    if(op<=0)return;
    while(R.fine&&s<R.ws*0.75)R=R.half||(R.half=halfFill(R));
    const X0=Math.max(0,Math.floor((R.bx/R.ws-ox)*s)), X1=Math.min(w,Math.ceil(((R.bx+R.bw)/R.ws-ox)*s));
    const Y0=Math.max(0,Math.floor((R.by/R.ws-oy)*s)), Y1=Math.min(h,Math.ceil(((R.by+R.bh)/R.ws-oy)*s));
    if(X1<=X0||Y1<=Y0)return;
    const sr=R.srcRect;
    const U0=Math.max(0,Math.min(X0,Math.floor((sr[0]-ox)*s)-2)), U1=Math.min(w,Math.max(X1,Math.ceil((sr[2]-ox)*s)+2));
    const V0=Math.max(0,Math.min(Y0,Math.floor((sr[1]-oy)*s)-2)), V1=Math.min(h,Math.max(Y1,Math.ceil((sr[3]-oy)*s)+2));
    const uw=U1-U0, uh=V1-V0;
    if(uw<1||uh<1)return;
    const snap=new Uint8ClampedArray(uw*uh*4);
    for(let y=V0;y<V1;y++)snap.set(d.subarray((y*w+U0)*4,(y*w+U1)*4),(y-V0)*uw*4);
    const bw=R.bw, bh=R.bh, A=R.alpha, C=R.corr, OX=R.offX, OY=R.offY;
    const col=[0,0,0], tmp=[0,0,0];
    for(let y=Y0;y<Y1;y++){
      const gy=(oy+(y+0.5)/s)*R.ws-R.by-0.5;
      if(gy<-0.5||gy>bh-0.5)continue;
      const gyc=gy<0?0:gy>bh-1?bh-1:gy, j0=gyc|0, j1=j0<bh-1?j0+1:j0, fy=gyc-j0;
      for(let x=X0;x<X1;x++){
        const gx=(ox+(x+0.5)/s)*R.ws-R.bx-0.5;
        if(gx<-0.5||gx>bw-0.5)continue;
        const gxc=gx<0?0:gx>bw-1?bw-1:gx, i0=gxc|0, i1=i0<bw-1?i0+1:i0, fx=gxc-i0;
        const p00=j0*bw+i0, p01=j0*bw+i1, p10=j1*bw+i0, p11=j1*bw+i1;
        const w00=(1-fx)*(1-fy), w01=fx*(1-fy), w10=(1-fx)*fy, w11=fx*fy;
        const a=A[p00]*w00+A[p01]*w01+A[p10]*w10+A[p11]*w11;
        if(a<=0.002)continue;
        const lx=x-U0, ly=y-V0;
        if(OX){
          // blend what each neighbouring offset copies, not the offsets
          // themselves: where the fill switches source, an averaged offset
          // would read from somewhere in between
          col[0]=col[1]=col[2]=0;
          const ps=[p00,p01,p10,p11], wt=[w00,w01,w10,w11];
          for(let k=0;k<4;k++){
            if(wt[k]<=0)continue;
            sampleRGB(snap,uw,uh,lx+OX[ps[k]]*s,ly+OY[ps[k]]*s,tmp);
            col[0]+=tmp[0]*wt[k]; col[1]+=tmp[1]*wt[k]; col[2]+=tmp[2]*wt[k];
          }
        }else{
          sampleRGB(snap,uw,uh,lx+R.off[0]*s,ly+R.off[1]*s,col);
        }
        if(C){
          col[0]+=C[p00*3]*w00+C[p01*3]*w01+C[p10*3]*w10+C[p11*3]*w11;
          col[1]+=C[p00*3+1]*w00+C[p01*3+1]*w01+C[p10*3+1]*w10+C[p11*3+1]*w11;
          col[2]+=C[p00*3+2]*w00+C[p01*3+2]*w01+C[p10*3+2]*w10+C[p11*3+2]*w11;
        }
        const k=a*op, i=(y*w+x)*4, si=(ly*uw+lx)*4;
        d[i]  =snap[si]  +(col[0]-snap[si])*k;
        d[i+1]=snap[si+1]+(col[1]-snap[si+1])*k;
        d[i+2]=snap[si+2]+(col[2]-snap[si+2])*k;
      }
    }
  }

  // ── The developed source: the photo with spots and geometry applied ──
  // Drawn at scale s (output px per photo px) and cached, so tone sliders,
  // masks and panning never pay for it again. Returns the original image
  // untouched when there is nothing to do.
  let devSeq=0;
  function tagSource(img){ if(img&&!img._srcKey)img._srcKey='src'+(++devSeq); return img; }
  function developedSource(item,e,orient,s){
    const img=item.img;
    tagSource(img);
    const spots=(e&&e.heal)||[];
    const geoOn=geoActive(e);
    if(!spots.length&&!geoOn)return img;
    const W=img.naturalWidth||img.width, H=img.naturalHeight||img.height;
    s=Math.max(0.02,Math.min(1,s));
    const w=Math.max(1,Math.round(W*s)), h=Math.max(1,Math.round(H*s));
    const ready=spots.map((sp,i)=>spotResult(item,spots,i));
    const healKey=w+'x'+h+'|'+spots.map((sp,i)=>sp.id+':'+sp.v+':'+(ready[i]?ready[i].uid:0)+':'+(sp.opacity==null?100:sp.opacity)).join(',');
    const gs=geoSig(e,orient);
    const devKey=healKey+'#'+gs;
    item._devCache=item._devCache||new Map();
    const hit=item._devCache.get(devKey);
    if(hit){item._devCache.delete(devKey);item._devCache.set(devKey,hit);return hit;}
    let healed=item._healImg&&item._healImg.key===healKey?item._healImg:null;
    if(!healed){
      const cv=newCanvas(w,h), g=cv.getContext('2d',RF);
      g.imageSmoothingQuality='high';
      g.drawImage(img,0,0,w,h);
      const id=g.getImageData(0,0,w,h);
      const tgt={d:id.data,w,h,s:w/W,ox:0,oy:0};
      ready.forEach((R,i)=>{if(R)renderSpot(tgt,spots[i],R);});
      healed=item._healImg={key:healKey,data:id.data,w,h};
    }
    const out=newCanvas(w,h), og=out.getContext('2d',RF);
    const oid=og.createImageData(w,h);
    if(geoOn){
      warpData(healed.data,oid.data,w,h,w/W,buildGeoCached(item,e,orient,W,H));
    }else oid.data.set(healed.data);
    og.putImageData(oid,0,0);
    out._srcKey='dev'+(++devSeq); out._origW=W; out.naturalWidth=W; out.naturalHeight=H;
    item._devCache.set(devKey,out);
    while(item._devCache.size>3)item._devCache.delete(item._devCache.keys().next().value);
    return out;
  }
  function buildGeoCached(item,e,orient,W,H){
    const k=geoSig(e,orient)+'|'+W+'x'+H;
    if(item._geo&&item._geo.k===k)return item._geo.g;
    const g=buildGeo(e,orient,W,H);
    item._geo={k,g};
    return g;
  }

  // ══ LENS BLUR ════════════════════════════════
  // Background blur that behaves like a wide-aperture lens. Maps made once
  // per photo by on-device AI drive it: depth (Depth Anything V2: how near
  // each pixel is) and a subject (MODNet: a person, down to their hair; or
  // SlimSAM: the outline of anything you tap). They are packed into one
  // small RGBA canvas in the photo's own coordinates (R depth, G subject, B
  // your refine strokes), so they follow crop, zoom, rotation and
  // perspective exactly the way the photo does.
  //
  // How much a pixel blurs grows with its depth's distance from the focused
  // depth, outside a band you can widen (Focus range), and keeps growing
  // with distance, so the far background softens more than the middle
  // distance. That is how a real lens behaves: blur follows the difference
  // in inverse distance, which is what the depth model gives. The blur is
  // gathered in linear light from a pyramid whose levels are discs, the
  // shape of an open aperture, so bright points open into round bokeh and
  // out-of-focus shapes keep the clean edge real blur has, where a Gaussian
  // smears them into haze. Only light that is itself out of focus spreads:
  // the subject and anything else in focus stay out of the blur around them
  // (no glow), and the subject is laid back on top through its matte. The
  // blurred areas get the photo's own grain back, so they don't look pasted
  // on.

  // the blur radius of each pyramid level, in full-size pixels (0 = sharp)
  const LENS_R=[0,3,7,14,28,56,112,224,448];
  const LENS_MAX=0.04;       // the largest blur radius, as a share of the width
  let lin8=null;
  function srgbToLin(){
    if(lin8)return lin8;
    lin8=new Float32Array(256);
    for(let i=0;i<256;i++){const c=i/255;lin8[i]=c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4);}
    return lin8;
  }
  const LIN_LUT_N=4096;
  let linToSrgbLut=null;
  function linToSrgb(x){
    if(!linToSrgbLut){
      linToSrgbLut=new Float32Array(LIN_LUT_N+2);
      for(let i=0;i<=LIN_LUT_N+1;i++){const c=i/LIN_LUT_N;
        linToSrgbLut[i]=255*(c<=0.0031308?c*12.92:1.055*Math.pow(c,1/2.4)-0.055);}
    }
    // bright bokeh is allowed above white; roll it off rather than clip hard
    if(x>0.9)x=0.9+0.1*(1-Math.exp(-(x-0.9)/0.1));
    if(x<=0)return 0;
    return readAt(linToSrgbLut,x*LIN_LUT_N);
  }
  function lensActive(v,p){return !!(v&&v.lens&&v.lens.amount>0&&p&&p.lens&&p.lens.canvas);}

  // The maps, drawn through the same placement as the photo, at the size of
  // the canvas being rendered
  let lensMapCanvas=null;
  function placeLensMaps(c,w,h,p){
    const cv=c.canvas, W=cv.width, H=cv.height;
    if(!lensMapCanvas||lensMapCanvas.width!==W||lensMapCanvas.height!==H)lensMapCanvas=newCanvas(W,H);
    const g=lensMapCanvas.getContext('2d',RF);
    g.setTransform(1,0,0,1,0,0);
    g.fillStyle='rgb(0,0,128)'; g.fillRect(0,0,W,H);
    g.setTransform(W/w,0,0,H/h,0,0);
    g.imageSmoothingEnabled=true; g.imageSmoothingQuality='high';
    drawPlaced(g,Object.assign({},p,{img:p.lens.canvas}));
    return g.getImageData(0,0,W,H).data;
  }

  // The work is cached in three tiers, so each control redoes only what it
  // changes: the photo's own maps (A), the maps for one focus (B: where you
  // focus, Focus range), and the blur pyramid (P: Highlights, Bokeh). The
  // Blur slider redoes only the last, cheap step.
  let lensCacheA=null, lensCacheB=null, lensCacheP=null;
  function lensPrepareA(d,W,H,maps,key){
    if(lensCacheA&&lensCacheA.key===key)return lensCacheA;
    lensCacheB=lensCacheP=null;
    const n=W*H;
    const Y=new Float32Array(n), D0=fbuf(31,n), M0=fbuf(32,n);
    for(let i=0,p=0;p<n;i+=4,p++){
      Y[p]=0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2];
      D0[p]=maps[i]/255; M0[p]=maps[i+1]/255;
    }
    // snap both maps to the photo's own edges (they are made at ~768px)
    const D=new Float32Array(n), M=new Float32Array(n);
    const rD=Math.max(2,Math.round(W*fvZ*0.006)), rM=Math.max(1,Math.round(W*fvZ*0.004));
    guidedFast(Y,D0,D,W,H,rD,90,Math.max(1,Math.round(rD/4)),0);
    guidedFast(Y,M0,M,W,H,rM,60,Math.max(1,Math.round(rM/3)),0);
    for(let p=0;p<n;p++){
      const m=M[p]; M[p]=m<0.04?0:m>0.96?1:(m-0.04)/0.92;
      const z=D[p]; D[p]=z<0?0:z>1?1:z;
    }
    // Paint blur lifts the subject's protection where it is painted, both
    // for the final composite and for what may spread in the blur below
    for(let i=2,p=0;p<n;i+=4,p++){const rb=(maps[i]-128)/127;if(rb>0.02)M[p]*=1-rb;}
    // Highlights lifts points of light, not bright areas. The white top-hat
    // (the photo minus its morphological opening) keeps only bright features
    // smaller than the opening's square, so lamps, glints and sky through
    // leaves bloom while a white shirt, a bright sky and their edges keep
    // their brightness when blurred
    const T=new Float32Array(n);
    {
      const r=Math.max(2,Math.round(W*fvZ*0.005)), t=fbuf(36,n);
      morph(Y,t,W,H,r,false); morph(t,T,W,H,r,true);     // opening
      // a square can't follow a curved edge, so the opening misses slivers
      // up to 0.42r thick along it; widening it by that much closes them,
      // while a real point of light, with nothing bright beside it, stays
      morph(T,t,W,H,Math.ceil(r*0.42),true);
      for(let p=0;p<n;p++)T[p]=Y[p]-t[p];
    }
    lensCacheA={key,Y,D,M,T,grain:lensGrain(Y,W,H)};
    return lensCacheA;
  }

  // The maps for one focus: which subject stays sharp, the depth around it,
  // and how much each pixel blurs (C: 0 sharp, 1 full), strokes included
  function lensPrepareB(A,W,H,maps,L,info,key){
    if(lensCacheB&&lensCacheB.key===key)return lensCacheB;
    lensCacheP=null;
    const n=W*H, protect=!!info.protect, fd=info.fd==null?0.6:info.fd, band=lensBand(L,info.hs);
    let M=A.M, D=A.D;
    // Only people near the focus distance are kept crisp, and each of them
    // whole (an outline you tapped is kept whole too: you chose it)
    if(protect&&info.kind==='person')M=lensPeopleNear(A.M,D,W,H,fd,band);
    // Where depth jumps across the focused distance, at the edge of
    // something near against something far, the filtered map passes through
    // the focused depth for a pixel or two, and would draw a thin sharp line
    // round anything out of focus. There each pixel takes the depth of
    // whichever side it is closer to, so the jump is clean
    {
      const rS=Math.max(1,Math.round(W*fvZ*0.004)), lo=fbuf(48,n), hi=fbuf(49,n);
      const nearEdge=fd+band.hw, farEdge=fd-band.hw;
      morph(D,lo,W,H,rS,false); morph(D,hi,W,H,rS,true);
      let Ds=null;
      for(let p=0;p<n;p++){
        const a=lo[p], b=hi[p];
        if(a<farEdge&&b>nearEdge&&b-a>0.1){
          if(!Ds)Ds=new Float32Array(D.subarray(0,n));
          const z=D[p]; Ds[p]=z-a<b-z?a:b;
        }
      }
      if(Ds)D=Ds;
    }
    if(protect)D=lensDehalo(D,M,W,H,fd-band.hw,fd+band.hw);
    const C=new Float32Array(n);
    for(let i=2,p=0;p<n;i+=4,p++){
      let c=lensCoc(D[p],fd,L,band);
      const rb=(maps[i]-128)/127;
      if(rb<-0.02)c*=1+rb; else if(rb>0.02)c+=(1-c)*rb;
      C[p]=c;
    }
    lensCacheB={key,M,D,C};
    return lensCacheB;
  }
  // The people in a matte, each kept sharp or blurred whole. A person is
  // one connected patch of it, at the middle of the depths inside it, so
  // hair (whose own depth reads as background) and an arm held out stay as
  // sharp as the face, while a passer-by further back blurs with everything
  // at their distance. The soft edge round a patch goes with that patch;
  // faint matte away from any patch is dropped.
  function lensPeopleNear(M0,D,W,H,fd,band){
    const n=W*H, lab=new Int32Array(n), q=new Int32Array(n), keep=[0];
    let nl=0;
    for(let s=0;s<n;s++){
      if(lab[s]||M0[s]<=0.5)continue;
      lab[s]=++nl;
      let qh=0, qt=0; q[qt++]=s;
      const dv=[];
      while(qh<qt){
        const p=q[qh++], x=p%W;
        if(qh&1)dv.push(D[p]);
        if(x>0&&!lab[p-1]&&M0[p-1]>0.5){lab[p-1]=nl;q[qt++]=p-1;}
        if(x<W-1&&!lab[p+1]&&M0[p+1]>0.5){lab[p+1]=nl;q[qt++]=p+1;}
        if(p>=W&&!lab[p-W]&&M0[p-W]>0.5){lab[p-W]=nl;q[qt++]=p-W;}
        if(p<n-W&&!lab[p+W]&&M0[p+W]>0.5){lab[p+W]=nl;q[qt++]=p+W;}
      }
      dv.sort((a,b)=>a-b);
      const e=Math.abs(dv[dv.length>>1]-fd)-band.hw-0.06;
      keep[nl]=e<=0?1:e>=0.1?0:1-smooth(e/0.1);
    }
    const F=fbuf(37,n), G=fbuf(38,n), out=new Float32Array(n);
    for(let p=0;p<n;p++)F[p]=lab[p]?keep[lab[p]]:0;
    morph(F,G,W,H,Math.max(2,Math.round(Math.max(W,H)*fvZ*0.01)),true);
    for(let p=0;p<n;p++)out[p]=M0[p]*(lab[p]?F[p]:G[p]);
    return out;
  }
  // The depth model sees the photo at about 518px, so just outside the
  // subject its depth is pulled towards the subject's own, and a ring of
  // background would stay sharp round them. That ring takes the depth of
  // what lies beyond it instead, when that is out of focus: further away,
  // or in front of the focus when the subject is seen through something
  // nearer. Something really standing beside the subject, like the flower
  // under a butterfly, keeps its depth: what lies beyond the ring is just
  // as near. And what is already in front of the focus, like a stem across
  // a wing, is left alone: pushing it back would bring it into focus.
  function lensDehalo(D,M,W,H,farEdge,nearEdge){
    const n=W*H, Mb=fbuf(41,n);
    let any=0;
    for(let p=0;p<n;p++){const b=M[p]>0.5?1:0;Mb[p]=b;any+=b;}
    if(any<n*0.0005)return D;
    const r1=Math.max(2,Math.round(Math.max(W,H)*fvZ*0.012)), r2=r1*2;
    const Md=fbuf(42,n), tmp=fbuf(43,n), num=fbuf(44,n), den=fbuf(45,n), a1=fbuf(46,n), Ms=fbuf(47,n);
    morph(Mb,Md,W,H,r1,true);                   // the subject, grown by r1
    for(let p=0;p<n;p++){const o=1-Md[p];num[p]=D[p]*o;den[p]=o;}
    boxBlurLuma(num,tmp,a1,W,H,r2); boxBlurLuma(a1,tmp,num,W,H,r2);
    boxBlurLuma(den,tmp,a1,W,H,r2); boxBlurLuma(a1,tmp,den,W,H,r2);
    boxBlurLuma(Md,tmp,Ms,W,H,Math.max(1,r1>>1));
    const out=new Float32Array(D.subarray(0,n));
    for(let p=0;p<n;p++){
      const w=Ms[p]*(1-M[p]), z=out[p];
      if(w<0.002||den[p]<0.02||z>nearEdge)continue;
      const f=num[p]/den[p];
      if(f<z||(f>nearEdge&&z>=farEdge))out[p]=z+(f-z)*w;
    }
    return out;
  }

  // How grainy the photo is: the finest detail in its flattest places,
  // where there is nothing but grain (sd, in 0..255 levels)
  function lensGrain(Y,W,H){
    const B=8, bw=Math.floor(W/B), bh=Math.floor(H/B);
    if(bw<4||bh<4)return 0;
    const sig=[];
    for(let by=0;by<bh;by++)for(let bx=0;bx<bw;bx++){
      let s2=0, mean=0, cnt=0;
      for(let y=by*B+1;y<by*B+B-1;y++)for(let x=bx*B+1;x<bx*B+B-1;x++){
        const p=y*W+x, v=Y[p], hp=v-0.25*(Y[p-1]+Y[p+1]+Y[p-W]+Y[p+W]);
        mean+=v; s2+=hp*hp; cnt++;
      }
      mean/=cnt;
      if(mean<20||mean>235)continue;          // clipped: no grain to see
      sig.push(Math.sqrt(s2/cnt)/1.118);       // that filter lifts noise by 1.118
    }
    if(sig.length<16)return 0;
    sig.sort((a,b)=>a-b);
    return sig[Math.floor(sig.length*0.1)];
  }
  // Gaussian-like grain, the same for a pixel on every render (mean 0, sd 1)
  function grainN(x,y){
    let h=(Math.imul(x,374761393)+Math.imul(y,668265263))|0;
    h=Math.imul(h^(h>>>13),1274126177); h^=h>>>16;
    return (((h&1023)+((h>>>10)&1023)+((h>>>20)&1023))/1023-1.5)*2;
  }

  // Erosion (min) or dilation (max) over a (2r+1)x(2r+1) square, separable,
  // by van Herk / Gil-Werman: three comparisons a pixel whatever the size
  let morphG=null, morphH=null, morphT=null;
  function morph1(src,dst,n,stride,off,r,isMax){
    const k=2*r+1, L=n+2*r, pad=isMax?-1e9:1e9, g=morphG, hb=morphH;
    for(let j=0;j<L;j++){
      const i=j-r, v=i>=0&&i<n?src[off+i*stride]:pad;
      g[j]=j%k===0?v:isMax?(g[j-1]>v?g[j-1]:v):(g[j-1]<v?g[j-1]:v);
    }
    for(let j=L-1;j>=0;j--){
      const i=j-r, v=i>=0&&i<n?src[off+i*stride]:pad;
      hb[j]=(j===L-1||(j+1)%k===0)?v:isMax?(hb[j+1]>v?hb[j+1]:v):(hb[j+1]<v?hb[j+1]:v);
    }
    for(let i=0;i<n;i++){const a=hb[i], b=g[i+2*r];dst[off+i*stride]=isMax?(a>b?a:b):(a<b?a:b);}
  }
  function morph(src,dst,w,h,r,isMax){
    const need=Math.max(w,h)+2*r+2;
    if(!morphG||morphG.length<need){morphG=new Float32Array(need);morphH=new Float32Array(need);}
    if(!morphT||morphT.length<w*h)morphT=new Float32Array(w*h);
    for(let y=0;y<h;y++)morph1(src,morphT,w,1,y*w,r,isMax);
    for(let x=0;x<w;x++)morph1(morphT,dst,h,w,x,r,isMax);
  }
  // [1,2,1]/4 in both directions, in place, on 4-channel float data
  function blur121(a,w,h){
    const t=new Float32Array(a.length);
    for(let y=0;y<h;y++){
      const row=y*w;
      for(let x=0;x<w;x++){
        const l=row+(x>0?x-1:0), c=row+x, r=row+(x<w-1?x+1:x);
        for(let k=0;k<4;k++)t[c*4+k]=(a[l*4+k]+2*a[c*4+k]+a[r*4+k])*0.25;
      }
    }
    for(let y=0;y<h;y++){
      const u=(y>0?y-1:0)*w, m=y*w, dn=(y<h-1?y+1:y)*w;
      for(let x=0;x<w;x++)for(let k=0;k<4;k++)
        a[(m+x)*4+k]=(t[(u+x)*4+k]+2*t[(m+x)*4+k]+t[(dn+x)*4+k])*0.25;
    }
  }
  // The aperture, as taps [dx, dy, weight] at a pyramid level's own size:
  // a disc of radius 3.5, each tap weighted by how much of its pixel the
  // disc covers so the edge is smooth. Bubble lifts the rim, as an
  // over-corrected lens does; Soft is a Gaussian
  const LENS_RHO=3.5, lensKernels={};
  function lensKernel(shape){
    if(lensKernels[shape])return lensKernels[shape];
    const R=Math.ceil(LENS_RHO), taps=[];
    let sum=0;
    for(let dy=-R;dy<=R;dy++)for(let dx=-R;dx<=R;dx++){
      let w;
      if(shape==='soft'){const sg=LENS_RHO/2;w=Math.exp(-(dx*dx+dy*dy)/(2*sg*sg));}
      else{
        let c=0;
        for(let sy=0;sy<5;sy++)for(let sx=0;sx<5;sx++){
          const x=dx+(sx+0.5)/5-0.5, y=dy+(sy+0.5)/5-0.5;
          if(x*x+y*y<=LENS_RHO*LENS_RHO)c++;
        }
        w=c/25;
        if(w>0&&shape==='bubble'){const u=Math.min(1,Math.hypot(dx,dy)/LENS_RHO);w*=0.55+0.45*u*u*u*u;}
      }
      if(w>1e-3){taps.push([dx,dy,w]);sum+=w;}
    }
    taps.forEach(t=>{t[2]/=sum;});
    return lensKernels[shape]=taps;
  }
  // 4-channel data through a kernel, edges clamped; only inside the box
  // x0..x1, y0..y1 when one is given (the rest stays 0)
  function lensConvolve(src,w,h,taps,x0,y0,x1,y1){
    const out=new Float32Array(w*h*4), R=Math.ceil(LENS_RHO), nt=taps.length;
    const off=new Int32Array(nt), tx=new Int32Array(nt), ty=new Int32Array(nt), tw=new Float32Array(nt);
    taps.forEach((t,k)=>{tx[k]=t[0];ty[k]=t[1];tw[k]=t[2];off[k]=(t[1]*w+t[0])*4;});
    if(x0==null){x0=0;y0=0;x1=w-1;y1=h-1;}
    for(let y=y0;y<=y1;y++){
      const midY=y>=R&&y<h-R;
      for(let x=x0;x<=x1;x++){
        const o=(y*w+x)*4;
        let r=0, g=0, b=0, a=0;
        if(midY&&x>=R&&x<w-R){
          for(let k=0;k<nt;k++){const i=o+off[k], q=tw[k];r+=src[i]*q;g+=src[i+1]*q;b+=src[i+2]*q;a+=src[i+3]*q;}
        }else{
          for(let k=0;k<nt;k++){
            let xx=x+tx[k], yy=y+ty[k];
            xx=xx<0?0:xx>=w?w-1:xx; yy=yy<0?0:yy>=h?h-1:yy;
            const i=(yy*w+xx)*4, q=tw[k];
            r+=src[i]*q;g+=src[i+1]*q;b+=src[i+2]*q;a+=src[i+3]*q;
          }
        }
        out[o]=r; out[o+1]=g; out[o+2]=b; out[o+3]=a;
      }
    }
    return out;
  }
  // half size, each pixel the average of the 2x2 below it
  function lensHalve(cur,w2,h2){
    const w3=Math.ceil(w2/2), h3=Math.ceil(h2/2), nx=new Float32Array(w3*h3*4);
    for(let y=0;y<h2;y++){
      const r3=(y>>1)*w3;
      for(let x=0;x<w2;x++){
        const a=(y*w2+x)*4, b=(r3+(x>>1))*4;
        nx[b]+=cur[a]; nx[b+1]+=cur[a+1]; nx[b+2]+=cur[a+2]; nx[b+3]+=cur[a+3];
      }
    }
    for(let q=0;q<w3*h3;q++){const sc=1/((Math.min(2,w2-(q%w3)*2))*(Math.min(2,h2-((q/w3)|0)*2)));
      nx[q*4]*=sc;nx[q*4+1]*=sc;nx[q*4+2]*=sc;nx[q*4+3]*=sc;}
    return {data:nx,w:w3,h:h3};
  }
  // A pyramid: linear light, highlights boosted, premultiplied by wt, how
  // much each pixel may spread into its neighbours. Level 1 is a small
  // Gaussian at half size; each one after is the aperture disc at half the
  // size of the one before, so its radius doubles: 7, 14, 28 ... pixels.
  // Only the part of each level that anything reaches is worked out
  function lensPyramid(d,W,H,A,L,wt){
    const lin=srgbToLin(), hb=(L.boost==null?30:L.boost)/100, Y=A.Y, T=A.T;
    const w2=Math.ceil(W/2), h2=Math.ceil(H/2);
    const base=new Float32Array(w2*h2*4);
    let bx0=w2, by0=h2, bx1=-1, by1=-1;
    for(let y=0;y<H;y++){
      const row=(y>>1)*w2, yh=y>>1;
      for(let x=0;x<W;x++){
        const p=y*W+x, w=wt[p];
        if(w<=0)continue;
        const i=p*4, xh=x>>1, q=(row+xh)*4;
        let r=lin[d[i]], g=lin[d[i+1]], b=lin[d[i+2]];
        if(hb>0){
          const t=(Y[p]-226)/26, u=(T[p]-14)/40;
          if(t>0&&u>0){
            const st=t>1?1:t*t*(3-2*t), su=u>1?1:u*u*(3-2*u);
            const k=1+6*hb*st*su; r*=k; g*=k; b*=k;
          }
        }
        base[q]+=r*w; base[q+1]+=g*w; base[q+2]+=b*w; base[q+3]+=w;
        if(xh<bx0)bx0=xh; if(xh>bx1)bx1=xh; if(yh<by0)by0=yh; if(yh>by1)by1=yh;
      }
    }
    for(let q=0;q<w2*h2;q++){const sc=1/((Math.min(2,W-(q%w2)*2))*(Math.min(2,H-((q/w2)|0)*2)));
      base[q*4]*=sc;base[q*4+1]*=sc;base[q*4+2]*=sc;base[q*4+3]*=sc;}
    const levels=[], smaxAll=W*fvZ*LENS_MAX, taps=lensKernel(L.shape||'round'), R=Math.ceil(LENS_RHO);
    const l1=new Float32Array(base); blur121(l1,w2,h2);
    levels.push({w:w2,h:h2,f:2,data:l1});
    let cur=base, cw=w2, ch=h2, f=2;
    for(let k=2;k<LENS_R.length;k++){
      if(LENS_R[k-1]>=smaxAll*1.05||Math.min(cw,ch)<8)break;
      if(k>2){
        const hv=lensHalve(cur,cw,ch);cur=hv.data;cw=hv.w;ch=hv.h;f*=2;
        bx0>>=1; by0>>=1; bx1>>=1; by1>>=1;
      }
      // what this level reaches: the weighted area, grown by the disc
      bx0=Math.max(0,bx0-R); by0=Math.max(0,by0-R); bx1=Math.min(cw-1,bx1+R); by1=Math.min(ch-1,by1+R);
      levels.push({w:cw,h:ch,f,data:bx1<bx0?new Float32Array(cw*ch*4):lensConvolve(cur,cw,ch,taps,bx0,by0,bx1,by1)});
    }
    return levels;
  }
  // A pixel's share in the near field: out of focus in front of the
  // focus, and not the subject
  function lensNearW(D,C,M,p,nearEdge,protect){
    const c=C[p];
    if(D[p]<=nearEdge||c<=0.05)return 0;
    let a=c>=0.15?1:(c-0.05)/0.1;
    if(protect)a*=1-M[p];
    return a;
  }
  // The pyramid for one focus, with what each pixel may spread
  function lensPyramids(d,W,H,A,B,L,protect,key){
    if(lensCacheP&&lensCacheP.key===key)return lensCacheP;
    const n=W*H, M=B.M, C=B.C, wt=fbuf(50,n);
    for(let p=0;p<n;p++){
      // edge pixels that are partly subject carry its colour: keep them out
      let w=1;
      if(protect){const m=M[p];w=m>=0.62?0:m<=0.02?1:Math.pow(1-1.6*m,1.5);}
      // light spreads only as far as its own blur, so what is in focus
      // doesn't glow into the blur beside it
      const c=C[p];
      if(c<0.25){const u=c/0.25;w*=0.002+0.998*u*u*(3-2*u);}
      wt[p]=w;
    }
    lensCacheP={key,levels:lensPyramid(d,W,H,A,L,wt)};
    return lensCacheP;
  }
  // What is out of focus in front of the focus spreads its blur over what
  // it hides, as a stem lying across a wing does through a real lens: soft-
  // edged, not cut out round the wing. Near pixels are sorted into layers by
  // how far they blur (each pixel shared between the two nearest radii),
  // each layer is spread by its own disc, and laid over the subject and
  // over anything else in focus, the smallest blur first. Focus on the
  // background, and the person nearer than it blurs over it the same way.
  // (What is behind the focus, blurred itself, already takes in the light
  // in front of it in the main blur.)
  function lensNearField(d,W,H,A,L,D,C,M,S,nearEdge,protect,out){
    const lin=srgbToLin(), hb=(L.boost==null?30:L.boost)/100, Y=A.Y, T=A.T, nlv=LENS_R.length;
    const lay=[];
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){
      const p=y*W+x, s=S[p];
      if(s<1)continue;
      const a=lensNearW(D,C,M,p,nearEdge,protect);
      if(a<=0)continue;
      let k=1; while(k<nlv-1&&LENS_R[k]<s)k++;
      const lo=k-1; let t=(s-LENS_R[lo])/(LENS_R[k]-LENS_R[lo]); if(t>1)t=1;
      const i=p*4;
      let r=lin[d[i]], g=lin[d[i+1]], b=lin[d[i+2]];
      if(hb>0){
        const tt=(Y[p]-226)/26, u=(T[p]-14)/40;
        if(tt>0&&u>0){
          const st=tt>1?1:tt*tt*(3-2*tt), su=u>1?1:u*u*(3-2*u);
          const kk=1+6*hb*st*su; r*=kk; g*=kk; b*=kk;
        }
      }
      for(let h2=0;h2<2;h2++){
        const j=h2?k:lo, wj=a*(h2?t:1-t);
        if(j<1||wj<=0)continue;
        let Lj=lay[j];
        if(!Lj){
          const f=j<=2?2:1<<(j-1), w=Math.ceil(W/f), h=Math.ceil(H/f);
          Lj=lay[j]={j,f,w,h,data:new Float32Array(w*h*4),x0:w,y0:h,x1:-1,y1:-1};
        }
        const xx=(x/Lj.f)|0, yy=(y/Lj.f)|0, o=(yy*Lj.w+xx)*4;
        Lj.data[o]+=r*wj; Lj.data[o+1]+=g*wj; Lj.data[o+2]+=b*wj; Lj.data[o+3]+=wj;
        if(xx<Lj.x0)Lj.x0=xx; if(xx>Lj.x1)Lj.x1=xx; if(yy<Lj.y0)Lj.y0=yy; if(yy>Lj.y1)Lj.y1=yy;
      }
    }
    const taps=lensKernel(L.shape||'round'), R=Math.ceil(LENS_RHO), V=[0,0,0];
    for(let j=1;j<nlv;j++){
      const Lj=lay[j]; if(!Lj)continue;
      const {f,w,h}=Lj, sc=1/(f*f), dt=Lj.data;
      for(let q=0;q<dt.length;q++)dt[q]*=sc;
      const gr=j===1?2:R+1;
      const x0=Math.max(0,Lj.x0-gr), y0=Math.max(0,Lj.y0-gr), x1=Math.min(w-1,Lj.x1+gr), y1=Math.min(h-1,Lj.y1+gr);
      if(j===1)blur121(dt,w,h);
      else Lj.data=lensConvolve(dt,w,h,taps,x0,y0,x1,y1);
      // lay it over what is in focus behind it (the subject, by how much each
      // pixel is subject, and anything else, by how sharp it is)
      const X0=x0*f, Y0=y0*f, X1=Math.min(W-1,(x1+1)*f-1), Y1=Math.min(H-1,(y1+1)*f-1);
      for(let y=Y0;y<=Y1;y++)for(let x=X0;x<=X1;x++){
        const p=y*W+x, c=C[p];
        let rf=D[p]>nearEdge?0:c<=0.05?1:c>=0.25?0:1-(c-0.05)/0.2;
        if(protect&&M[p]>rf)rf=M[p];
        if(rf<=0.02)continue;
        const wv=lensSample(Lj,x,y,V);
        if(wv<0.004)continue;
        // Through a lens the blurred edge of something near is half see-
        // through on both sides of its outline. Inside it, what is behind
        // can't be known, so it is all drawn outside: twice the cover,
        // fading from full at the outline to nothing a blur's width away
        const cov=(wv>=0.5?1:2*wv)*rf;
        const o=p*3, iw=1/wv;
        out[o]+=(V[0]*iw-out[o])*cov; out[o+1]+=(V[1]*iw-out[o+1])*cov; out[o+2]+=(V[2]*iw-out[o+2])*cov;
        if(S[p]<0.35)S[p]=0.35;   // make sure the final pass writes it
      }
    }
  }
  // bilinear read of a pyramid level at full-res pixel (x,y); returns weight
  function lensSample(L,x,y,out){
    let gx=(x+0.5)/L.f-0.5, gy=(y+0.5)/L.f-0.5;
    if(gx<0)gx=0; if(gy<0)gy=0; if(gx>L.w-1)gx=L.w-1; if(gy>L.h-1)gy=L.h-1;
    const x0=gx|0, y0=gy|0, x1=x0<L.w-1?x0+1:x0, y1=y0<L.h-1?y0+1:y0, fx=gx-x0, fy=gy-y0, a=L.data;
    const i00=(y0*L.w+x0)*4, i01=(y0*L.w+x1)*4, i10=(y1*L.w+x0)*4, i11=(y1*L.w+x1)*4;
    const w00=(1-fx)*(1-fy), w01=fx*(1-fy), w10=(1-fx)*fy, w11=fx*fy;
    out[0]=a[i00]*w00+a[i01]*w01+a[i10]*w10+a[i11]*w11;
    out[1]=a[i00+1]*w00+a[i01+1]*w01+a[i10+1]*w10+a[i11+1]*w11;
    out[2]=a[i00+2]*w00+a[i01+2]*w01+a[i10+2]*w10+a[i11+2]*w11;
    return a[i00+3]*w00+a[i01+3]*w01+a[i10+3]*w10+a[i11+3]*w11;
  }

  // How much a pixel blurs, from 0 (sharp) to 1 (full), given its depth.
  // It eases out of the in-focus band, then grows steadily with the
  // difference in depth, so the far background blurs more than the middle.
  // hs: how far the subject itself reaches either side of the focus, so
  // the band holds all of it, and what stands beside it, in focus
  function lensBand(L,hs){
    const rg=(L.range==null?30:L.range)/100;
    return {hw:0.015+0.25*Math.pow(rg,1.4)+(hs||0), tz:0.25+0.45*rg};
  }
  function lensCoc(z,fd,L,band){
    const b=band||lensBand(L);
    const e=Math.abs(z-fd)-b.hw;
    if(e<=0)return 0;
    const c=e>=b.tz?1:e/b.tz;
    return c<0.2?c*c*2.77778:(c-0.1)*1.11111;
  }

  // The whole effect, from the photo's pixels d (W x H) onto the frame F, which
  // already holds the photo: only what blurs is written. maps: placed RGBA maps.
  // info: {fd: focus depth, protect: keep the subject sharp, kind: 'person'
  // or 'object' (an outline)}. key names the photo and its maps. view: draw
  // the depth map instead (near warm, far cool, the in-focus band green).
  function lensData(d,F,W,H,maps,L,info,key,view){
    const n=W*H, lin=srgbToLin();
    const fd=info.fd==null?0.6:info.fd, protect=!!info.protect, band=lensBand(L,info.hs);
    const A=lensPrepareA(d,W,H,maps,key);
    const keyB=key+'|'+fd.toFixed(4)+'|'+(protect?1:0)+'|'+(info.kind||'')+'|'+(L.range==null?30:L.range)+'|'+(info.hs||0).toFixed(4);
    const B=lensPrepareB(A,W,H,maps,L,info,keyB);
    const D=B.D, M=B.M, C=B.C;
    if(view){
      for(let i=0,p=0;p<n;i+=4,p++){
        const z=D[p], c=lensCoc(z,fd,L,band);
        let r=20+235*z*z, g=40+170*z, b=90+60*(1-z);
        if(protect&&M[p]>0.5){r=r*0.5+120;g=g*0.5+120;b=b*0.5+120;}
        const inF=1-c;
        r=r*(1-0.45*inF); g=g*(1-0.45*inF)+120*inF; b=b*(1-0.45*inF);
        const rb=maps[i+2]-128;
        if(rb<-20){r=r*0.6;g=g*0.6+100;b=b*0.6;} else if(rb>20){r=r*0.6+100;g*=0.6;b*=0.6;}
        F[i]=Math.min(255,r); F[i+1]=Math.min(255,g); F[i+2]=Math.min(255,b);
      }
      return;
    }
    const smax=W*fvZ*LENS_MAX*Math.max(0,Math.min(1,L.amount/100));
    if(smax<0.3)return;
    const P=lensPyramids(d,W,H,A,B,L,protect,keyB+'|'+(L.boost==null?30:L.boost)+'|'+(L.shape||'round'));
    const levels=P.levels, nl=levels.length;
    const S=fbuf(33,n);
    for(let p=0;p<n;p++)S[p]=smax*C[p];
    const Av=[0,0,0], Bv=[0,0,0], out=fbuf(35,n*3);
    for(let y=0;y<H;y++){
      for(let x=0;x<W;x++){
        const p=y*W+x, i=p*4, s=S[p];
        let r=lin[d[i]], g=lin[d[i+1]], b=lin[d[i+2]];
        if(s>=0.35){
          // levels[k-1] has radius LENS_R[k]; the one below is k-1 (0 = sharp)
          let k=1; while(k<nl&&LENS_R[k]<s)k++;
          const lo=k-1;
          let t=(s-LENS_R[lo])/(LENS_R[k]-LENS_R[lo]); if(t>1)t=1;
          let ar=r, ag=g, ab=b;
          if(lo>0){const wa=lensSample(levels[lo-1],x,y,Av);if(wa>1e-4){ar=Av[0]/wa;ag=Av[1]/wa;ab=Av[2]/wa;}}
          let br=ar, bg=ag, bb=ab;
          const wb=lensSample(levels[k-1],x,y,Bv);
          if(wb>1e-4){br=Bv[0]/wb;bg=Bv[1]/wb;bb=Bv[2]/wb;}
          const sr=r, sg=g, sb=b;
          r=ar+(br-ar)*t; g=ag+(bg-ag)*t; b=ab+(bb-ab)*t;
          if(protect){const m=M[p];r+=(sr-r)*m;g+=(sg-g)*m;b+=(sb-b)*m;}
        }
        out[p*3]=r; out[p*3+1]=g; out[p*3+2]=b;
      }
    }
    lensNearField(d,W,H,A,L,D,C,M,S,fd+band.hw,protect,out);
    // Round or bubble bokeh: the brightest points in the blurred area become
    // crisp discs the size of their blur, as an aperture draws them
    const shape=L.shape||'round', hb=(L.boost==null?30:L.boost)/100;
    if(shape!=='soft'&&hb>0)lensSprites(d,W,H,S,M,A.T,out,shape,hb,protect,lin);
    // the photo's grain, back where the blur smoothed it away
    const gs=Math.min(4,A.grain||0);
    for(let y=0,p=0;y<H;y++)for(let x=0;x<W;x++,p++){
      const s=S[p];
      if(s<0.35)continue;
      const i=p*4;
      let r=linToSrgb(out[p*3]), g=linToSrgb(out[p*3+1]), b=linToSrgb(out[p*3+2]);
      if(gs>0.3){
        let k=(s-0.35)/2.5; if(k>1)k=1;
        if(protect)k*=1-M[p];
        const z=grainN(x,y)*gs*k; r+=z; g+=z; b+=z;
      }
      F[i]=r<0?0:r>255?255:r; F[i+1]=g<0?0:g>255?255:g; F[i+2]=b<0?0:b>255?255:b;
    }
  }

  function lensSprites(d,W,H,S,M,T,out,shape,hb,protect,lin){
    const B=4, bw=Math.ceil(W/B), bh=Math.ceil(H/B);
    const bestY=new Float32Array(bw*bh), bestP=new Int32Array(bw*bh).fill(-1);
    const sumY=new Float32Array(bw*bh), cnt=new Uint16Array(bw*bh);
    // Only lights well inside the blur open into discs: right beside
    // something sharp, the bright texture of its edge (a white sleeve's
    // knit) would spatter dots along it. And only near-white points: light
    // that isn't clipped is already as bright as it really was
    const Smin=fbuf(51,W*H);
    morph(S,Smin,W,H,Math.max(2,Math.round(W*fvZ*0.006)),false);
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){
      const p=y*W+x, i=p*4, Yv=0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2];
      const q=((y/B)|0)*bw+((x/B)|0);
      sumY[q]+=Yv; cnt[q]++;
      if(Smin[p]<4||(protect&&M[p]>0.3)||Yv<230||T[p]<34)continue;
      if(Yv>bestY[q]){bestY[q]=Yv;bestP[q]=p;}
    }
    const cands=[];
    for(let by=0;by<bh;by++)for(let bx=0;bx<bw;bx++){
      const q=by*bw+bx, v=bestY[q]; if(!v)continue;
      // a point of light, not a bright area: it must outshine what is around it
      let peak=true, around=0, na=0;
      for(let dy=-2;dy<=2&&peak;dy++)for(let dx=-2;dx<=2;dx++){
        if(!dx&&!dy)continue;
        const xx=bx+dx, yy=by+dy; if(xx<0||yy<0||xx>=bw||yy>=bh)continue;
        const o=yy*bw+xx;
        if(Math.abs(dx)<=1&&Math.abs(dy)<=1&&bestY[o]>v){peak=false;break;}
        around+=sumY[o]/cnt[o]; na++;
      }
      if(peak&&na&&v-around/na>32)cands.push(q);
    }
    cands.sort((a,b)=>bestY[b]-bestY[a]);
    const N=Math.min(cands.length,500), cx=W/2, cy=H/2, hd=Math.hypot(cx,cy);
    for(let c=0;c<N;c++){
      const p=bestP[cands[c]], x0=p%W, y0=(p/W)|0, i=p*4;
      const rho=Math.max(2,S[p]);
      const ex=Math.min(1,(bestY[cands[c]]-230)/25);
      const amp=hb*1.1*ex*Math.min(1,64/(rho*rho));
      if(amp<0.002)continue;
      const cr=lin[d[i]], cg=lin[d[i+1]], cb=lin[d[i+2]];
      // towards the corners the lens barrel clips each disc into a cat's
      // eye: two discs, pulled apart along the line to the centre, overlap
      const vx=(cx-x0)/hd, vy=(cy-y0)/hd, vr=Math.hypot(vx,vy);
      const sh=0.375*Math.pow(vr,1.5)*rho, ux=vr>1e-6?vx/vr:0, uy=vr>1e-6?vy/vr:0;
      const ax=x0-ux*sh, ay=y0-uy*sh, bx=x0+ux*sh, by=y0+uy*sh;
      const R=Math.ceil(rho+1);
      for(let y=Math.max(0,y0-R);y<=Math.min(H-1,y0+R);y++){
        for(let x=Math.max(0,x0-R);x<=Math.min(W-1,x0+R);x++){
          const ra=Math.hypot(x-ax,y-ay), rb=Math.hypot(x-bx,y-by);
          if(ra>rho+1||rb>rho+1)continue;
          let a=(ra<=rho-1?1:(rho+1-ra)/2)*(rb<=rho-1?1:(rho+1-rb)/2);
          if(shape==='bubble'){const u=Math.min(1,Math.max(ra,rb)/rho);a*=0.5+0.5*u*u*u*u*u*u;}
          const q=y*W+x;
          if(protect&&M[q]>0.5)continue;
          const k=amp*a;
          out[q*3]+=cr*k; out[q*3+1]+=cg*k; out[q*3+2]+=cb*k;
          if(S[q]<0.35)S[q]=0.35;   // make sure the final pass writes it
        }
      }
    }
  }

  // ══ MASKS ════════════════════════════════════
  // Local adjustments, Lightroom-style. Each mask is a shape (or a range
  // selection) plus its own full set of adjustments. Geometry is stored in
  // NORMALISED 0..1 frame coordinates so a mask placed on the preview lands in
  // exactly the same spot on the full-size export.
  //
  // Compositing is done with canvas alpha rather than a JS pixel loop: the mask
  // is painted into its own canvas, punched into a copy of the image with
  // destination-in, and drawn back over the base. Geometric masks therefore
  // cost no per-pixel JS at all; only the range masks need to read pixels.
  const MASK_TYPES=[
    {id:'linear', name:'Linear',    hint:'Drag across the photo — good for skies'},
    {id:'radial', name:'Radial',    hint:'Drag to place an ellipse — good for subjects'},
    {id:'brush',  name:'Brush',     hint:'Paint directly onto the photo'},
    {id:'lum',    name:'Luminance', hint:'Select by brightness'},
    {id:'color',  name:'Colour',    hint:'Select by hue'},
    // found by AI on the device (see AI SELECTIONS)
    {id:'subject',    name:'Subject',    hint:'The main subject'},
    {id:'background', name:'Background', hint:'Everything but the subject'},
    {id:'sky',        name:'Sky',        hint:'The sky'},
    {id:'object',     name:'Object',     hint:'Tap anything to select it'},
    {id:'depth',      name:'Depth',      hint:'Select by distance'},
  ];

  // A mask is a stack of components. The first establishes the shape; later
  // ones add to it, cut out of it, or intersect with it. That is what lets a
  // sky gradient be trimmed around a mountain, or a radial be narrowed to just
  // its bright pixels — the thing that makes masking actually usable.
  const COMPONENT_MODES=[
    {id:'add',       name:'Add',       op:'source-over'},
    {id:'subtract',  name:'Subtract',  op:'destination-out'},
    {id:'intersect', name:'Intersect', op:'destination-in'},
  ];

  function blankComponent(type,mode){
    const c={cid:'c'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),
             type, mode:mode||'add', feather:55, placed:false};
    if(type==='linear') Object.assign(c,{x1:0.5,y1:0.10,x2:0.5,y2:0.55});
    if(type==='radial') Object.assign(c,{mcx:0.5,mcy:0.5,rx:0.32,ry:0.32,mrot:0});
    if(type==='brush')  Object.assign(c,{strokes:[],size:0.10,flow:100});
    if(type==='lum')    Object.assign(c,{lo:0,hi:38,soft:22});
    if(type==='color')  Object.assign(c,{hue:210,range:34,soft:22});
    if(isAiPart(type))  Object.assign(c,{feather:0,grow:0});
    if(type==='object') Object.assign(c,{u:null,v:null,lv:0});      // where you tapped; lv: which size of it
    if(type==='depth')  Object.assign(c,{near:0,far:45,soft:15});
    return c;
  }

  function blankMask(type){
    const m={
      id:'m'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),
      type, name:(MASK_TYPES.find(t=>t.id===type)||{}).name||'Mask',
      invert:false, opacity:100, adj:{}, components:[blankComponent(type,'add')]
    };
    MASK_ADJ.forEach(a=>m.adj[a.key]=0);
    return m;
  }

  // Tolerate anything created before components existed
  function normaliseMask(m){
    if(!m.components||!m.components.length){
      const c=blankComponent(m.type,'add');
      ['x1','y1','x2','y2','mcx','mcy','rx','ry','mrot','strokes','size','flow','lo','hi','soft','hue','range','feather']
        .forEach(k=>{ if(m[k]!==undefined)c[k]=m[k]; });
      c.placed=true;
      m.components=[c];
    }
    m.components.forEach(c=>{ if(c.feather==null)c.feather=55; });
    return m;
  }

  // The controls a mask offers: the ones that make sense locally
  const MASK_ADJ=ADJUSTMENTS.filter(a=>a.mask);
  function maskIsEdited(m){return MASK_ADJ.some(a=>(m.adj[a.key]||0)!==0);}
  function maskGeoSig(m){
    return JSON.stringify((m.components||[]).map(c=>[c.type,c.mode,c.feather,
      c.x1,c.y1,c.x2,c.y2,c.mcx,c.mcy,c.rx,c.ry,c.mrot,c.size,c.flow,
      (c.strokes||[]).length,c.lo,c.hi,c.soft,c.hue,c.range]));
  }

  function newCanvas(w,h){
    const c=document.createElement('canvas');
    c.width=Math.max(1,Math.round(w)); c.height=Math.max(1,Math.round(h));
    return c;
  }

  // Smooth 0..1 ramp; avoids the hard banding a linear ramp gives on gradients
  function smooth(t){ t=t<0?0:t>1?1:t; return t*t*(3-2*t); }

  // ── Alpha map for one mask, as a canvas whose alpha channel is the mask ──
  // Range components run a per-pixel loop, so their alpha is cached against the
  // base render. Dragging a mask's own adjustment slider does not change the
  // base, so the loop is skipped entirely on those frames.
  let maskCache=new Map();
  function invalidateMaskCache(){maskCache.clear();}

  // Geometric components are drawn in PHOTO space: the context is given the
  // photo's own placement (pan, zoom, rotation, flips), so coordinates are
  // photo pixels. space={w,h,p}: frame size in drawing units and the photo's
  // placement in it. Without it the photo is taken to fill the frame exactly.
  function imageSpace(g,cw,ch,space){
    const FW=space?space.w:cw, FH=space?space.h:ch;
    const p=space?space.p:{cx:FW/2,cy:FH/2,w:FW,h:FH,rot:0,fh:1,fv:1};
    g.setTransform(cw/FW,0,0,ch/FH,0,0);
    g.translate(p.cx,p.cy);
    if(p.rot)g.rotate(p.rot);
    g.scale(p.fh||1,p.fv||1);
    g.translate(-p.w/2,-p.h/2);
    return p;
  }

  function buildComponentCanvas(m,w,h,baseCtx,baseSig,space){
    const isRange=(m.type==='lum'||m.type==='color');
    let key=null;
    if(isRange){
      key=m.type+'|'+w+'x'+h+'|'+m.lo+','+m.hi+','+m.soft+','+m.hue+','+m.range+'|'+(baseSig||'');
      const hit=maskCache.get(key);
      if(hit)return hit;
    }
    const mc=newCanvas(w,h), g=mc.getContext('2d');

    if(m.type==='linear'){
      const P=imageSpace(g,w,h,space);
      const x1=m.x1*P.w, y1=m.y1*P.h, x2=m.x2*P.w, y2=m.y2*P.h;
      const big=Math.max(P.w,P.h)*4;          // covers the frame at any rotation
      if(Math.abs(x2-x1)<0.5 && Math.abs(y2-y1)<0.5){
        g.fillStyle='rgba(255,255,255,1)'; g.fillRect(-big,-big,big*3,big*3);
      }else{
        const grad=g.createLinearGradient(x1,y1,x2,y2);
        // feather widens the transition band around the midpoint of the drag
        const half=Math.max(0.004,(m.feather/100))*0.5;
        grad.addColorStop(0,'rgba(255,255,255,1)');
        grad.addColorStop(Math.max(0,0.5-half),'rgba(255,255,255,1)');
        grad.addColorStop(Math.min(1,0.5+half),'rgba(255,255,255,0)');
        grad.addColorStop(1,'rgba(255,255,255,0)');
        g.fillStyle=grad; g.fillRect(-big,-big,big*3,big*3);
      }
      g.setTransform(1,0,0,1,0,0);

    }else if(m.type==='radial'){
      g.save();
      const P=imageSpace(g,w,h,space);
      g.translate(m.mcx*P.w, m.mcy*P.h);
      if(m.mrot)g.rotate(m.mrot);
      // scale a unit circle into the ellipse so rx/ry can differ
      g.scale(Math.max(1e-4,m.rx*P.w), Math.max(1e-4,m.ry*P.h));
      const grad=g.createRadialGradient(0,0,0,0,0,1);
      const inner=Math.max(0,1-Math.max(0.02,m.feather/100));
      grad.addColorStop(0,'rgba(255,255,255,1)');
      grad.addColorStop(inner,'rgba(255,255,255,1)');
      grad.addColorStop(1,'rgba(255,255,255,0)');
      g.fillStyle=grad;
      g.fillRect(-1.02,-1.02,2.04,2.04);
      g.restore();

    }else if(m.type==='brush'){
      const P=imageSpace(g,w,h,space);
      const R=Math.min(P.w,P.h);
      (m.strokes||[]).forEach(st=>{
        g.globalCompositeOperation = st.erase ? 'destination-out' : 'source-over';
        const r=Math.max(0.5,(st.size||m.size)*R*0.5);
        const a=Math.max(0.02,(st.flow==null?m.flow:st.flow)/100);
        const soft=Math.max(0,1-Math.max(0.04,m.feather/100));
        (st.points||[]).forEach(pt=>{
          const px=pt.x*P.w, py=pt.y*P.h;
          const rg=g.createRadialGradient(px,py,0,px,py,r);
          rg.addColorStop(0,'rgba(255,255,255,'+a+')');
          rg.addColorStop(soft,'rgba(255,255,255,'+a+')');
          rg.addColorStop(1,'rgba(255,255,255,0)');
          g.fillStyle=rg;
          g.beginPath(); g.arc(px,py,r,0,Math.PI*2); g.fill();
        });
      });
      g.globalCompositeOperation='source-over';
      g.setTransform(1,0,0,1,0,0);

    }else if(m.type==='lum' || m.type==='color'){
      // Range masks are the only ones that must read the image
      if(!baseCtx)return mc;
      const bw=baseCtx.canvas.width, bh=baseCtx.canvas.height;
      const bd=baseCtx.getImageData(0,0,bw,bh).data;
      const out=g.createImageData(mc.width,mc.height);
      const od=out.data;
      const sx=bw/mc.width, sy=bh/mc.height;
      if(m.type==='lum'){
        const lo=m.lo/100*255, hi=m.hi/100*255;
        const soft=Math.max(1,m.soft/100*255);
        for(let y=0;y<mc.height;y++){
          for(let x=0;x<mc.width;x++){
            const bi=((y*sy|0)*bw+(x*sx|0))*4;
            const l=0.2126*bd[bi]+0.7152*bd[bi+1]+0.0722*bd[bi+2];
            // full inside [lo,hi], ramping out over `soft` either side
            let a;
            if(l<lo)      a=smooth(1-(lo-l)/soft);
            else if(l>hi) a=smooth(1-(l-hi)/soft);
            else          a=1;
            const oi=(y*mc.width+x)*4;
            od[oi]=od[oi+1]=od[oi+2]=255;
            od[oi+3]=a*255;
          }
        }
      }else{
        const target=((m.hue%360)+360)%360;
        const range=Math.max(1,m.range);
        const soft=Math.max(1,m.soft);
        for(let y=0;y<mc.height;y++){
          for(let x=0;x<mc.width;x++){
            const bi=((y*sy|0)*bw+(x*sx|0))*4;
            const r=bd[bi]/255, gg=bd[bi+1]/255, b=bd[bi+2]/255;
            const mx=Math.max(r,gg,b), mn=Math.min(r,gg,b), d=mx-mn;
            let hdeg=0;
            if(d>0.0001){
              if(mx===r)      hdeg=60*(((gg-b)/d)%6);
              else if(mx===gg)hdeg=60*(((b-r)/d)+2);
              else            hdeg=60*(((r-gg)/d)+4);
              if(hdeg<0)hdeg+=360;
            }
            let dist=Math.abs(hdeg-target);
            if(dist>180)dist=360-dist;
            let a = dist<=range ? 1 : smooth(1-(dist-range)/soft);
            // near-grey pixels have no meaningful hue, so exclude them
            a *= smooth(d/0.12);
            const oi=(y*mc.width+x)*4;
            od[oi]=od[oi+1]=od[oi+2]=255;
            od[oi+3]=a*255;
          }
        }
      }
      g.putImageData(out,0,0);
    }

    if(key){
      if(maskCache.size>24)maskCache.clear();
      maskCache.set(key,mc);
    }
    return mc;
  }

  function invertCanvas(src,w,h){
    const inv=newCanvas(w,h), ig=inv.getContext('2d');
    ig.fillStyle='#fff'; ig.fillRect(0,0,inv.width,inv.height);
    ig.globalCompositeOperation='destination-out';
    ig.drawImage(src,0,0);
    return inv;
  }

  // ── Snapping a mask to the photo's edges ─────
  // The AI's maps are made at about 768px, and a brush is only as exact as the
  // hand holding it. Both are taken to the photo's own edges here, at the size
  // being drawn, so an export's are as crisp as its pixels. A brush or a shape
  // goes through the guided filter above. The AI's get more than that, in the
  // same spirit: within a small window the mask is a straight
  // line through the photo's colours. But the line is fitted only to what is
  // surely in or surely out, and then asked about the pixels between. Fitted
  // to the rough edge itself, as the plain filter is, it leaves a halo as wide
  // as the error. Pixels in between get a faint vote, for places too fine to
  // hold anything sure, like twigs against the sky; and it goes round twice,
  // the second time learning from what the first settled right beside the edge.
  // Where the colours can't tell the two sides apart, the mask is left alone.
  const SNAP_WEAK=0.02;
  let snapCache=new Map(), snapLast=new Map(), snapGuide=null;
  function snapForget(){snapCache.clear();snapLast.clear();snapGuide=null;}
  function planes(at,k,n){const a=[];for(let i=0;i<k;i++){const b=fbuf(at+i,n);b.fill(0,0,n);a.push(b);}return a;}
  // The fit over one grid of sums S (colour, its products, and both again
  // weighted by the mask; 13: weight). Six numbers a cell: the line (3 slopes
  // and where it starts), how much of the mask it explains, and its say, each
  // times that say, averaged over the windows that hold the cell
  function snapFit(S,w,h,r,at){
    const n=w*h, tmp=fbuf(at,n);
    let spare=fbuf(at+1,n);
    for(let k=0;k<14;k++){boxBlurLuma(S[k],tmp,spare,w,h,r);const a=S[k];S[k]=spare;spare=a;}
    const A=planes(at+2,6,n), eps=60;
    for(let q=0;q<n;q++){
      const wt=S[13][q], wi=S[9][q], wo=wt-wi;
      if(wt<1e-5||wi<wt*1e-3||wo<wt*1e-3)continue;       // only one side in reach: nothing to learn
      const iw=1/wt, mr=S[0][q]*iw, mg=S[1][q]*iw, mb=S[2][q]*iw, mp=wi*iw, vp=mp*(1-mp);
      const rr=S[3][q]*iw-mr*mr+eps, rg=S[4][q]*iw-mr*mg, rb=S[5][q]*iw-mr*mb;
      const gg=S[6][q]*iw-mg*mg+eps, gb=S[7][q]*iw-mg*mb, bb=S[8][q]*iw-mb*mb+eps;
      const cr=S[10][q]*iw-mr*mp, cg=S[11][q]*iw-mg*mp, cb=S[12][q]*iw-mb*mp;
      const c00=gg*bb-gb*gb, c01=gb*rb-rg*bb, c02=rg*gb-gg*rb, det=rr*c00+rg*c01+rb*c02;
      if(!(det>1e-9))continue;
      const c11=rr*bb-rb*rb, c12=rg*rb-rr*gb, c22=rr*gg-rg*rg, id=1/det;
      let ar=(c00*cr+c01*cg+c02*cb)*id, ag=(c01*cr+c11*cg+c12*cb)*id, ab=(c02*cr+c12*cg+c22*cb)*id;
      const told=(ar*cr+ag*cg+ab*cb)/vp;
      // stretched so the outside's mean colour reads 0 and the inside's 1: a
      // fit always falls short of that, by more where one side is scarce
      const ii=1/wi, io=1/wo, or=(S[0][q]-S[10][q])*io, og=(S[1][q]-S[11][q])*io, ob=(S[2][q]-S[12][q])*io;
      const span=ar*(S[10][q]*ii-or)+ag*(S[11][q]*ii-og)+ab*(S[12][q]*ii-ob);
      if(span<0.02)continue;
      const say=vp*wt, k=say/span;
      ar*=k; ag*=k; ab*=k;
      A[0][q]=ar; A[1][q]=ag; A[2][q]=ab; A[3][q]=-(ar*or+ag*og+ab*ob);
      A[4][q]=(told<0?0:told>1?1:told)*say; A[5][q]=say;
    }
    const F=fbuf(at+8,n*6), r2=Math.max(1,r>>1);
    for(let k=0;k<6;k++){boxBlurLuma(A[k],tmp,spare,w,h,r2);for(let q=0;q<n;q++)F[q*6+k]=spare[q];}
    return F;
  }
  // P: the mask, 0..1. lab: 255 surely in, 0 surely out, anything between not
  // sure. d: the photo, W x H, whose long edge is L at this size. win: the
  // window, as a share of L. keep: leave a wide soft edge as it is (the falloff
  // of a depth range). zone: where leaves break up the sky; what the fit can't
  // settle there goes by likeness to the sky's colour.
  function snapMask(P,lab,d,W,H,L,win,keep,zone){
    const n=W*H, out=new Float32Array(n), IN=212, OUT=44;
    let x0=W, y0=H, x1=-1, y1=-1;
    for(let y=0,p=0;y<H;y++)for(let x=0;x<W;x++,p++){
      const l=lab[p];
      if(l>IN){out[p]=1;continue;}
      if(l<OUT)continue;
      if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y;
    }
    if(x1<0)return out;
    // only the part of the frame with something to settle, and what it can learn from
    const rw=Math.max(3,Math.round(L*win)), m=rw*4;
    x0=Math.max(0,x0-m); y0=Math.max(0,y0-m); x1=Math.min(W-1,x1+m); y1=Math.min(H-1,y1+m);
    const bw=x1-x0+1, bh=y1-y0+1, f1=Math.max(1,Math.round(rw/6)), f2=f1*4;
    const w1=Math.ceil(bw/f1), h1=Math.ceil(bh/f1), w2=Math.ceil(w1/4), h2=Math.ceil(h1/4), n2=w2*h2;
    const lb=new Uint8Array(bw*bh), ask=new Uint8Array(bw*bh), val=fbuf(60,bw*bh), sure=fbuf(61,bw*bh);
    for(let y=0,q=0;y<bh;y++)for(let x=0,p=(y0+y)*W+x0;x<bw;x++,q++,p++){const l=lab[p];lb[q]=l>IN?1:l<OUT?0:2;ask[q]=lb[q]===2?1:0;}
    // (a cell of the wide grid sums sixteen of the near one's)
    const V=new Float64Array(6), WIDE=0.02/16;
    let S2=null;
    for(let go=0;go<2;go++){
      const S=planes(62,14,w1*h1);
      for(let y=0,q=0;y<bh;y++){
        const c0=((y/f1)|0)*w1;
        for(let x=0,p=(y0+y)*W+x0;x<bw;x++,q++,p++){
          let l=lb[q], k=1;
          if(l===2){k=SNAP_WEAK;l=P[p];}
          const c=c0+((x/f1)|0), i=p*4, r=d[i], g=d[i+1], b=d[i+2], rk=r*k, gk=g*k, bk=b*k;
          S[13][c]+=k; S[0][c]+=rk; S[1][c]+=gk; S[2][c]+=bk;
          S[3][c]+=r*rk; S[4][c]+=r*gk; S[5][c]+=r*bk; S[6][c]+=g*gk; S[7][c]+=g*bk; S[8][c]+=b*bk;
          if(l>0){S[9][c]+=l*k; S[10][c]+=rk*l; S[11][c]+=gk*l; S[12][c]+=bk*l;}
        }
      }
      // the same sums on a coarser grid, for windows three times as wide: they
      // speak only where the near ones see just one side
      S2=planes(78,14,n2);
      for(let k=0;k<14;k++){const a=S[k], b=S2[k];for(let y=0,c=0;y<h1;y++){const r=(y>>2)*w2;for(let x=0;x<w1;x++,c++)b[r+(x>>2)]+=a[c];}}
      const rr=go?Math.max(3,Math.round(rw*0.6)):rw;
      const F1=snapFit(S,w1,h1,Math.max(1,Math.round(rr/f1)),94), F2=snapFit(S2,w2,h2,Math.max(1,Math.round(rr*3/f2)),104);
      for(let y=0,q=0;y<bh;y++){
        let a=(y+0.5)/f1-0.5; a=a<0?0:a>h1-1?h1-1:a;
        let b=(y+0.5)/f2-0.5; b=b<0?0:b>h2-1?h2-1:b;
        const ay=a|0, af=a-ay, ay1=(ay+1<h1?ay+1:ay)*w1, ay0=ay*w1, by=b|0, bf=b-by, by1=(by+1<h2?by+1:by)*w2, by0=by*w2;
        for(let x=0;x<bw;x++,q++){
          if(!ask[q])continue;
          let u=(x+0.5)/f1-0.5; u=u<0?0:u>w1-1?w1-1:u;
          let v=(x+0.5)/f2-0.5; v=v<0?0:v>w2-1?w2-1:v;
          const ux=u|0, uf=u-ux, ux1=ux+1<w1?ux+1:ux, vx=v|0, vf=v-vx, vx1=vx+1<w2?vx+1:vx;
          const i00=(ay0+ux)*6, i01=(ay0+ux1)*6, i10=(ay1+ux)*6, i11=(ay1+ux1)*6;
          const j00=(by0+vx)*6, j01=(by0+vx1)*6, j10=(by1+vx)*6, j11=(by1+vx1)*6;
          const a00=(1-uf)*(1-af), a01=uf*(1-af), a10=(1-uf)*af, a11=uf*af;
          const b00=(1-vf)*(1-bf)*WIDE, b01=vf*(1-bf)*WIDE, b10=(1-vf)*bf*WIDE, b11=vf*bf*WIDE;
          for(let k=0;k<6;k++)V[k]=F1[i00+k]*a00+F1[i01+k]*a01+F1[i10+k]*a10+F1[i11+k]*a11+F2[j00+k]*b00+F2[j01+k]*b01+F2[j10+k]*b10+F2[j11+k]*b11;
          if(!(V[5]>1e-9)){val[q]=0.5;sure[q]=0;continue;}
          const i=((y0+y)*W+x0+x)*4;
          val[q]=(V[0]*d[i]+V[1]*d[i+1]+V[2]*d[i+2]+V[3])/V[5]; sure[q]=V[4]/V[5];
        }
      }
      if(go)break;
      for(let y=0,q=0;y<bh;y++)for(let x=0,p=(y0+y)*W+x0;x<bw;x++,q++,p++){
        if(!ask[q]||sure[q]<0.5)continue;
        if(val[q]>0.85&&P[p]>0.5)lb[q]=1; else if(val[q]<0.15&&P[p]<0.5)lb[q]=0;
      }
    }
    // how soft the mask's own edge is, from its rise over about 6% of the photo
    const rs=Math.max(1,Math.round(L*0.03));
    for(let y=0,q=0;y<bh;y++)for(let x=0,p=(y0+y)*W+x0;x<bw;x++,q++,p++){
      if(!ask[q])continue;
      let s=(val[q]-0.5)*1.2+0.5; s=s<0?0:s>1?1:s;
      let k=smooth((sure[q]-0.3)/0.35), base=P[p];
      if(zone&&zone[p]>20&&k<1){
        // the sky's mean colour hereabouts, from the wide windows
        const c=Math.min(h2-1,(y/f2)|0)*w2+Math.min(w2-1,(x/f2)|0), wi=S2[9][c];
        if(wi>1e-6){
          const i=p*4, like=1-smooth((skyFar(d[i],d[i+1],d[i+2],S2[10][c]/wi,S2[11][c]/wi,S2[12][c]/wi)-22)/34);
          base+=(like-base)*Math.min(1,zone[p]/200);
        }
      }
      if(keep){
        const X=x0+x, Y=y0+y, xa=X>rs?X-rs:0, xb=X+rs<W?X+rs:W-1, ya=Y>rs?Y-rs:0, yb=Y+rs<H?Y+rs:H-1;
        const gx=Math.abs(P[Y*W+xb]-P[Y*W+xa]), gy=Math.abs(P[yb*W+X]-P[ya*W+X]), tight=smooth(((gx>gy?gx:gy)-0.35)/0.45);
        k*=tight;
      }
      out[p]=base+(s-base)*k;
    }
    return out;
  }
  // How unlike a sky's colour m a pixel is, 0 and up. Brighter is still sky (a
  // cloud, even one the sun has turned gold); darker counts against it, and
  // more the darker the sky
  function skyFar(r,g,b,mr,mg,mb){
    const dr=r-mr, dg=g-mg, db=b-mb, ys=0.2126*mr+0.7152*mg+0.0722*mb, dy=0.2126*dr+0.7152*dg+0.0722*db;
    const l=dy>0?dy*0.45:-dy*Math.min(2.2,110/Math.max(30,ys)), cr=dr-dy, cg=dg-dy, cb=db-dy;
    return Math.sqrt(l*l+(dy>6&&cg<=(cr>cb?cr:cb)?0.45:1.4)*(cr*cr+cg*cg+cb*cb));
  }
  // Move the edge out (grow above 0) or in, by up to about 1.5% of the photo,
  // and soften it. A blurred copy crosses a low level a little further out and
  // a high one a little further in: that crossing is the moved edge
  function softenMask(A,W,H,L,grow,feather){
    const n=W*H, tmp=fbuf(60,n), b=fbuf(61,n), c=fbuf(62,n);
    if(grow){
      const r=Math.max(1,Math.round(L*0.011*Math.abs(grow)/50));
      boxBlurLuma(A,tmp,b,W,H,r); boxBlurLuma(b,tmp,c,W,H,r);
      for(let p=0;p<n;p++){
        if(grow>0){const v=smooth((c[p]-0.04)/0.22);if(v>A[p])A[p]=v;}
        else{const v=1-smooth((0.96-c[p])/0.22);if(v<A[p])A[p]=v;}
      }
    }
    if(feather>0){
      const r=Math.max(1,Math.round(L*0.04*Math.pow(feather/100,1.4)));
      boxBlurLuma(A,tmp,b,W,H,r); boxBlurLuma(b,tmp,c,W,H,r);
      for(let p=0;p<n;p++)A[p]=c[p];
    }
  }

  // ── Parts that are snapped, and the AI's ─────
  // Subject, Background, Sky, Object and Depth are stored as what to look for
  // (and where you tapped), never as pictures. What they found lives with the
  // photo (see AI SELECTIONS) in its original coordinates, so it goes through
  // the same perspective warp and placement the photo does.
  const AI_PARTS={subject:1,background:1,sky:1,object:1,depth:1};
  function isAiPart(t){return !!AI_PARTS[t];}
  function canSnap(t){return isAiPart(t)||t==='brush'||t==='linear'||t==='radial';}
  function partSnaps(m){return canSnap(m.type)&&(m.snap==null?isAiPart(m.type):!!m.snap);}
  // where the photo's corners fall on a cw x ch canvas
  let unitCtx=null;
  function photoMatrix(cw,ch,space){
    unitCtx=unitCtx||newCanvas(1,1).getContext('2d');
    const P=imageSpace(unitCtx,cw,ch,space);
    unitCtx.scale(P.w,P.h);
    const t=unitCtx.getTransform();
    unitCtx.setTransform(1,0,0,1,0,0);
    return t;
  }
  function placeKey(cw,ch,space){
    const p=space.p;
    return cw+'x'+ch+'|'+space.w+','+space.h+'|'+Object.keys(p).filter(k=>typeof p[k]==='number').map(k=>p[k]).join(',');
  }
  // the photo itself, as it is placed: what masks are snapped to
  function maskGuide(cw,ch,space){
    const key=placeKey(cw,ch,space)+'|'+(space.p.img._srcKey||'');
    if(snapGuide&&snapGuide.key===key)return snapGuide.d;
    const c=newCanvas(cw,ch), g=c.getContext('2d',RF);
    g.setTransform(cw/space.w,0,0,ch/space.h,0,0);
    g.imageSmoothingQuality='high';
    drawPlaced(g,space.p);
    snapGuide={key,d:g.getImageData(0,0,cw,ch).data};
    return snapGuide.d;
  }
  // a small map over the photo, placed as the photo is, read back
  function readPlaced(cv,cw,ch,space){
    const c=newCanvas(cw,ch), g=c.getContext('2d',RF), P=imageSpace(g,cw,ch,space);
    g.imageSmoothingQuality='high';
    g.drawImage(cv,0,0,P.w,P.h);
    return g.getImageData(0,0,cw,ch).data;
  }
  function alphaCanvas(A,w,h){
    const c=newCanvas(w,h), g=c.getContext('2d'), id=g.createImageData(w,h), d=id.data;
    for(let p=0,i=0;p<w*h;p++,i+=4){d[i]=d[i+1]=d[i+2]=255;d[i+3]=A[p]*255+0.5;}
    g.putImageData(id,0,0);
    return c;
  }
  // everything a part's alpha depends on besides where the photo is
  function partSig(item,m,e){
    const st=m.strokes||[], ls=st[st.length-1], lp=ls&&ls.points[ls.points.length-1];
    return [m.cid,m.type,partSnaps(m)?1:0,m.feather,m.grow||0,e?e.id+','+(m.lv||0)+','+geoSig(edits,orientNow()):'',
      m.near,m.far,m.soft,m.x1,m.y1,m.x2,m.y2,m.mcx,m.mcy,m.rx,m.ry,m.mrot,
      st.length,ls?ls.points.length+','+lp.x+','+lp.y:''].join('|');
  }
  // the part as it is before snapping: rough, but quick to draw
  function roughPart(m,e,w,h,baseCtx,baseSig,space){
    if(!isAiPart(m.type))return buildComponentCanvas(m,w,h,baseCtx,baseSig,space);
    const c=newCanvas(w,h);
    if(!e||e.state!=='ready')return c;
    const g=c.getContext('2d'), P=imageSpace(g,c.width,c.height,space);
    g.imageSmoothingQuality='high';
    g.drawImage(selMap(queue[queueIdx],m,e).a,0,0,P.w,P.h);
    return c;
  }
  // The last finished result, moved with the photo. While the photo or a
  // slider is dragged, its edges needn't be worked out again on every frame
  function carryPart(last,rough,space){
    const c=newCanvas(rough.width,rough.height), g=c.getContext('2d');
    g.drawImage(rough,0,0);      // for whatever the drag brings into the frame
    g.setTransform(photoMatrix(c.width,c.height,space).multiply(last.at.inverse()));
    g.globalCompositeOperation='destination-out';
    g.fillRect(0,0,last.c.width,last.c.height);
    g.globalCompositeOperation='source-over';
    g.drawImage(last.c,0,0);
    return c;
  }
  function partCanvas(m,w,h,baseCtx,baseSig,space){
    const ai=isAiPart(m.type);
    if(!space||!(ai||partSnaps(m)))return buildComponentCanvas(m,w,h,baseCtx,baseSig,space);
    const item=queue[queueIdx], e=ai?selShown(item,m):null;
    if(ai&&!e)return newCanvas(w,h);
    const cw=Math.max(1,Math.round(w)), ch=Math.max(1,Math.round(h)), sig=partSig(item,m,e);
    const key=sig+'#'+placeKey(cw,ch,space)+'#'+(space.p.img._srcKey||'');
    const hit=snapCache.get(key);
    if(hit){snapCache.delete(key);snapCache.set(key,hit);return hit;}
    const last=snapLast.get(m.cid);
    if(drafting){
      const rough=()=>roughPart(m,e,w,h,baseCtx,baseSig,space);
      if(last&&last.sig===sig)return carryPart(last,rough(),space);
      // painting: what was snapped already stays, and the new stroke goes on as it is
      if(last&&m.type==='brush'&&maskDragging&&last.strokes===m.strokes.length-1){
        const st=m.strokes[last.strokes], c=carryPart(last,rough(),space), g=c.getContext('2d');
        g.setTransform(1,0,0,1,0,0);
        g.globalCompositeOperation=st.erase?'destination-out':'source-over';
        g.drawImage(buildComponentCanvas(Object.assign({},m,{strokes:[Object.assign({},st,{erase:false})]}),w,h,null,'',space),0,0);
        return c;
      }
      return rough();
    }
    const n=cw*ch, u=photoMatrix(cw,ch,space), L=Math.max(Math.hypot(u.a,u.b),Math.hypot(u.c,u.d)), snap=partSnaps(m);
    let A;
    if(ai){
      const mp=selMap(item,m,e), d=readPlaced(mp.rgb,cw,ch,space), P=new Float32Array(n);
      for(let p=0,i=0;p<n;p++,i+=4)P[p]=d[i]/255;
      if(snap){
        const lab=new Uint8Array(n), zone=mp.zone?new Uint8Array(n):null;
        for(let p=0,i=1;p<n;p++,i+=4){lab[p]=d[i];if(zone)zone[p]=d[i+1];}
        A=snapMask(P,lab,maskGuide(cw,ch,space),cw,ch,L,m.type==='sky'?0.03:0.02,m.type==='depth',zone);
      }else A=P;
      if(m.grow||m.feather>0)softenMask(A,cw,ch,L,m.grow||0,m.feather||0);
    }else{
      const g0=newCanvas(cw,ch).getContext('2d',RF);
      g0.drawImage(buildComponentCanvas(m,w,h,baseCtx,baseSig,space),0,0);
      // A hand-drawn shape often holds some of what lies outside it (sky, in an
      // ellipse round a dome), so there is nothing sure to learn from: the
      // guided filter draws it towards the edges near it, and no further
      const d=g0.getImageData(0,0,cw,ch).data, P=new Float32Array(n), Y=new Float32Array(n), G=maskGuide(cw,ch,space);
      for(let p=0,i=0;p<n;p++,i+=4){P[p]=d[i+3]/255;Y[p]=0.2126*G[i]+0.7152*G[i+1]+0.0722*G[i+2];}
      const r=Math.max(2,Math.round(L*0.02));
      A=new Float32Array(n);
      guidedFast(Y,P,A,cw,ch,r,60,Math.max(1,Math.round(r/4)),0);
      for(let p=0;p<n;p++){const v=(A[p]-0.04)/0.92;A[p]=v<0?0:v>1?1:v;}
    }
    const out=alphaCanvas(A,cw,ch);
    snapCache.set(key,out);
    while(snapCache.size>6)snapCache.delete(snapCache.keys().next().value);
    snapLast.set(m.cid,{sig,c:out,at:u,strokes:(m.strokes||[]).length});
    while(snapLast.size>8)snapLast.delete(snapLast.keys().next().value);
    return out;
  }

  // Composite the component stack into one alpha map
  function buildMaskCanvas(mask,w,h,baseCtx,baseSig,space){
    normaliseMask(mask);
    const out=newCanvas(w,h), g=out.getContext('2d');
    // a selection still being made selects nothing yet, even turned inside out;
    // as a later part, it simply isn't there yet
    if(selWaiting(mask.components[0]))return out;
    mask.components.forEach((comp,i)=>{
      if(i&&selWaiting(comp))return;
      const cc=partCanvas(comp,w,h,baseCtx,baseSig,space);
      // The first component has nothing to combine with, so it always paints
      const mode=(i===0)?'source-over':((COMPONENT_MODES.find(x=>x.id===comp.mode)||{}).op||'source-over');
      g.globalCompositeOperation=mode;
      g.drawImage(cc,0,0);
    });
    g.globalCompositeOperation='source-over';
    return mask.invert ? invertCanvas(out,w,h) : out;
  }

  // ── The public entry point: base render, then each mask composited on top ──
  // How the active mask is shown while editing. A red tint is hard to read over
  // skin or red subjects, so there are two alternatives.
  let maskOverlayStyle='tint';      // 'tint' | 'onblack' | 'mask'

  function renderPhoto(c,w,h,p,v,masks,overlayId){
    fvZ=p.vz||1; fvX=p.vx||0; fvY=p.vy||0;
    const cw=c.canvas.width, ch=c.canvas.height, n=cw*ch*4;   // device pixels
    const shown=(masks||[]).filter(m=>!m.hidden&&(maskIsEdited(m)||m.id===overlayId));
    if(!shown.length&&!isDeveloped(v,p)){
      c.save();
      c.beginPath();c.rect(0,0,w,h);c.clip();
      drawPlaced(c,p);
      c.restore();
      return;
    }
    const photo=photoFrame(c,w,h,p,v);
    if(!p.once&&(!workA||workA.length<n))workA=new Float32Array(n);
    const F=p.once?photo:workA;
    develop(F,cw,ch,v,fvX*cw/w,fvY*ch/h,F===photo?null:photo);

    let overlayMask=null;
    if(shown.length){
      // Range components select on the globally adjusted photo. They used to read
      // the live canvas, which by then held earlier masks' results and even the
      // red overlay tint — and the cache then kept that wrong selection after the
      // overlay was switched off. A clean snapshot, taken before any mask is
      // composited, fixes both. It is only made when a range component exists.
      let rangeSrc=null;
      if(shown.some(m=>normaliseMask(m).components.some(k=>k.type==='lum'||k.type==='color'))){
        rangeSrc=newCanvas(cw,ch).getContext('2d',RF);
        const id=rangeSrc.createImageData(cw,ch);
        toBytes(F,id.data,cw,ch);
        rangeSrc.putImageData(id,0,0);
      }
      // Everything that changes the base image, so a cached range selection is
      // dropped whenever what it selected from changes (the curve and mixer used
      // to be missing, which left a stale selection behind)
      const baseSig=JSON.stringify([ADJUSTMENTS.map(a=>v[a.key]),v.monoAmount,v.curves,v.mix,v.grades,
        v.points,p.img&&p.img._srcKey,p.rot,p.cx,p.cy,p.w,p.h,p.fh,p.fv]);

      // Each mask applies its own adjustments ON TOP of everything so far, so
      // where masks overlap their effects accumulate. Re-rendering each mask from
      // the source photo, as before, meant a later mask replaced an earlier one
      // in the overlap: a warmth-only sun radial undid the sky gradient around it.
      const zero=effective(blankEdits());
      let L=p.once?null:workB;
      for(const m of shown){
        const mc=buildMaskCanvas(m,cw,ch,rangeSrc,baseSig,{w,h,p});
        if(m.id===overlayId)overlayMask=mc;
        if(!maskIsEdited(m))continue;
        if(!L||L.length<n)L=new Float32Array(n);
        const a=combineAdjust(zero,m.adj), own=a.noise>0||!!a.dehaze;
        if(own){L.set(F.subarray(0,n));photoStages(L,cw,ch,a,srcScale(c,w,p));}
        develop(L,cw,ch,a,0,0,own?null:F);
        layMask(F,L,mc.getContext('2d').getImageData(0,0,cw,ch).data,(m.opacity==null?100:m.opacity)/100,n);
      }
      if(!p.once)workB=L;
    }
    const img=outImg&&outImg.width===cw&&outImg.height===ch?outImg:c.createImageData(cw,ch);
    if(!p.once)outImg=img;
    toBytes(F,img.data,cw,ch);
    c.putImageData(img,0,0);

    // Overlays go last, so no mask can ever be built from a tinted image
    if(overlayMask){
      c.save();
      c.setTransform(1,0,0,1,0,0);
      if(maskOverlayStyle==='mask'){
        // the mask itself: white where selected, black where not
        c.fillStyle='#000'; c.fillRect(0,0,cw,ch);
        const wm=newCanvas(cw,ch), wg=wm.getContext('2d');
        wg.fillStyle='#fff'; wg.fillRect(0,0,cw,ch);
        wg.globalCompositeOperation='destination-in'; wg.drawImage(overlayMask,0,0);
        c.drawImage(wm,0,0);
      }else if(maskOverlayStyle==='onblack'){
        // the photo where selected, black everywhere else
        const bk=newCanvas(cw,ch), bg=bk.getContext('2d');
        bg.fillStyle='#000'; bg.fillRect(0,0,cw,ch);
        bg.globalCompositeOperation='destination-out'; bg.drawImage(overlayMask,0,0);
        c.drawImage(bk,0,0);
      }else{
        const tint=newCanvas(cw,ch), tg=tint.getContext('2d');
        tg.fillStyle='rgba(225,70,70,1)'; tg.fillRect(0,0,cw,ch);
        tg.globalCompositeOperation='destination-in'; tg.drawImage(overlayMask,0,0);
        c.globalAlpha=0.45;
        c.drawImage(tint,0,0);
      }
      c.restore();
    }
  }

  // A mask's layer over the frame, as far as the mask (A: its bytes) lets it through
  function layMask(F,L,A,opacity,n){
    const k=Math.max(0,Math.min(1,opacity))/255;
    for(let i=0;i<n;i+=4){
      const t=A[i+3]*k;
      if(!t)continue;
      F[i]+=(L[i]-F[i])*t; F[i+1]+=(L[i+1]-F[i+1])*t; F[i+2]+=(L[i+2]-F[i+2])*t;
    }
  }

  // Mask adjustments stack on top of the global ones, clamped to slider range
  function combineAdjust(v,adj){
    const out=Object.assign({},v);
    MASK_ADJ.forEach(a=>{
      const add=adj[a.key]||0;
      if(!add)return;
      out[a.key]=Math.max(a.min,Math.min(a.max,(out[a.key]||0)+add));
    });
    return out;
  }



  // ── Resizable panel ──────────────────────────
  // Dragging the grip trades panel height for photo height. The canvas is
  // rebuilt as it moves (debounced) and the crop is rescaled proportionally,
  // reusing the same path as a window resize so the framing never drifts.
  const PANE_KEY='ttl_pane_h_v1';
  let paneH=300, panelCollapsed=false, gripDrag=null, paneApplyTimer=null;

  function clampPaneH(v){
    const stage=document.getElementById('frame-canvas-wrap');
    const avail=(stage?stage.parentElement.clientHeight:window.innerHeight)||window.innerHeight;
    // always leave room for the photo, and never shrink below one slider row
    return Math.max(0,Math.min(v,Math.round(avail*0.62)));
  }
  function applyPaneH(v,persist){
    paneH=clampPaneH(v);
    const panel=document.getElementById('fe-panel');
    if(panel)panel.style.setProperty('--fe-pane-h',paneH+'px');
    if(persist){try{localStorage.setItem(PANE_KEY,String(paneH));}catch(e){}}
  }
  // The height the panel opens with. A phone on its side has no use for one, and a
  // height worked out there would be far too small for the same phone upright: it
  // waits until the phone is turned
  let paneSized=false;
  function sizePane(){
    if(paneSized||SIDEWAYS.matches)return;
    paneSized=true;
    let saved=NaN;
    try{saved=parseInt(localStorage.getItem(PANE_KEY),10);}catch(e){}
    const panel=document.getElementById('fe-panel');
    if(panel)panel.classList.add('resizing');       // at once: the photo is given what it leaves
    // First run: size the panel to the screen rather than a fixed 300px, so a
    // short laptop window does not open with the photo already squeezed.
    applyPaneH(isNaN(saved)?Math.round(clampPaneH(99999)*0.58):saved,false);
    if(panel){void panel.offsetHeight;panel.classList.remove('resizing');}
  }
  // Rebuild the canvas for the new stage size, keeping the crop where it was
  function refitStage(){
    if(!imgEl||!canvasEl)return;
    const oldW=dispW;
    buildCanvas();
    if(oldW>0&&dispW>0){
      const k=dispW/oldW;
      scale*=k; cx*=k; cy*=k;
      minScale=minScaleFor();
      if(scale<minScale)scale=minScale;
      clamp(); syncZoomUI();
    }else{
      resetView();
    }
    draw();
  }
  function scheduleRefit(delay){
    clearTimeout(paneApplyTimer);
    paneApplyTimer=setTimeout(refitStage,delay==null?140:delay);
  }

  // Rebuilding the canvas on every frame of a resize is expensive, and doing it
  // on a debounce made the photo sit still and then jump. Instead the canvas is
  // scaled with a CSS transform as you drag — the compositor handles it, so it
  // tracks the finger exactly — and rebuilt at true resolution once on release.
  let gripStage=null;
  function previewScale(newStageH){
    const wrap=document.getElementById('frame-canvas-wrap');
    if(!wrap||!dispW||!imgEl)return 1;
    const fit=fitCanvasSize(wrap.clientWidth,newStageH);
    return fit.cw/dispW;
  }
  function setStageScale(k,animate){
    const outer=document.getElementById('frame-canvas-outer');
    if(!outer)return;
    outer.style.transition = animate ? 'transform .2s cubic-bezier(.25,.46,.45,.94)' : 'none';
    outer.style.transformOrigin='center center';
    outer.style.transform = (k===1) ? '' : 'scale('+k.toFixed(4)+')';
    outer.style.willChange = (k===1) ? '' : 'transform';
  }
  function clearStageScale(){
    const outer=document.getElementById('frame-canvas-outer');
    if(!outer)return;
    outer.style.transition='';
    outer.style.transform='';
    outer.style.willChange='';
  }

  window.feTogglePanel=function(){
    // beside the photo, the panel steps aside instead of folding down
    if(wideLayout()){document.getElementById('frame-overlay').classList.toggle('fe-solo');refitStage();return;}
    const wrap=document.getElementById('frame-canvas-wrap');
    const before=wrap?wrap.clientHeight:0;
    panelCollapsed=!panelCollapsed;
    const panel=document.getElementById('fe-panel');
    if(panel)panel.classList.toggle('collapsed',panelCollapsed);
    haptic(6);
    if(SIDEWAYS.matches){refitStage();return;}      // to the side it goes at once
    // Match the panel's own .2s height transition so the photo grows with it
    // rather than snapping once the panel has finished moving.
    if(wrap&&imgEl&&dispW){
      const after=before+(panelCollapsed?paneH:-paneH);
      setStageScale(previewScale(after),true);
      setTimeout(()=>{clearStageScale();refitStage();},210);
    }else{
      scheduleRefit(220);
    }
  };

  function initGrip(){
    sizePane();
    const grip=document.getElementById('fe-grip');
    const panel=document.getElementById('fe-panel');
    if(!grip||grip.dataset.wired)return;
    grip.dataset.wired='1';

    grip.addEventListener('pointerdown',e=>{
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      const wrap=document.getElementById('frame-canvas-wrap');
      gripStage=wrap?wrap.clientHeight:0;
      gripDrag={y:e.clientY,h:paneH};
      grip.classList.add('dragging');
      if(panel)panel.classList.add('resizing');
      if(panelCollapsed){panelCollapsed=false;panel&&panel.classList.remove('collapsed');}
      beginDraft();
    });
    grip.addEventListener('pointermove',e=>{
      if(!gripDrag)return;
      e.preventDefault();
      applyPaneH(gripDrag.h+(gripDrag.y-e.clientY),false);   // drag up = taller panel
      // The stage gains exactly what the panel gives up, so the target size can
      // be derived without reading layout back on every frame.
      const newStageH=gripStage-(paneH-gripDrag.h);
      setStageScale(previewScale(newStageH),false);
    });
    const stop=e=>{
      if(!gripDrag)return;
      if(grip.hasPointerCapture&&grip.hasPointerCapture(e.pointerId))grip.releasePointerCapture(e.pointerId);
      gripDrag=null;
      grip.classList.remove('dragging');
      if(panel)panel.classList.remove('resizing');
      applyPaneH(paneH,true);
      clearStageScale();
      gripStage=null;
      endDraft();
      refitStage();        // one real rebuild, at full resolution
    };
    grip.addEventListener('pointerup',stop);
    grip.addEventListener('pointercancel',stop);
    grip.addEventListener('dblclick',()=>window.feTogglePanel());
    // Keyboard: arrows resize, Enter collapses
    grip.addEventListener('keydown',e=>{
      if(e.key==='ArrowUp'){e.preventDefault();applyPaneH(paneH+24,true);scheduleRefit(0);}
      else if(e.key==='ArrowDown'){e.preventDefault();applyPaneH(paneH-24,true);scheduleRefit(0);}
      else if(e.key==='Enter'||e.key===' '){e.preventDefault();window.feTogglePanel();}
    });
  }

  // ══ MASK UI ══════════════════════════════════
  let activeMaskId=null, maskOverlayOn=true, brushErase=false;

  function curMasks(){ return (edits.masks=edits.masks||[]); }
  function curMask(){ return curMasks().find(m=>m.id===activeMaskId)||null; }
  function overlayId(){
    if(currentTab!=='mask'||!activeMaskId)return null;
    if(maskDragging)return activeMaskId;   // always see what you are shaping
    if(drafting)return null;               // hide while an adjustment is dragged, so it can be judged
    return maskOverlayOn?activeMaskId:null;
  }

  window.feAddMask=function(type){
    pushHistory();
    const m=blankMask(type);
    const n=curMasks().filter(x=>x.type===type).length;
    if(n)m.name=m.name+' '+(n+1);
    curMasks().push(m);
    activeMaskId=m.id;
    activeCompId=m.components[0].cid;
    fitDefaultToFrame(m.components[0]);
    eyedropMode=(type==='lum'||type==='color'||type==='depth');
    invalidateMaskCache();
    renderMaskUI(); scheduleDraw();
    const nextStep={linear:'drag on the photo',radial:'drag on the photo',brush:'paint on the photo',
                    lum:'tap a tone on the photo',color:'tap a colour on the photo',
                    object:'tap it on the photo',depth:'tap a distance on the photo'}[type];
    flash(m.name+' added'+(nextStep?' \u2014 '+nextStep:''));
  };

  window.feSelectMask=function(id){
    activeMaskId=(activeMaskId===id)?null:id;
    const m=curMask();
    if(m){normaliseMask(m);activeCompId=m.components[0].cid;}else{activeCompId=null;}
    renderMaskUI(); scheduleDraw();
  };

  window.feDeleteMask=function(id,ev){
    if(ev)ev.stopPropagation();
    pushHistory();
    const i=curMasks().findIndex(m=>m.id===id);
    if(i<0)return;
    const nm=curMasks()[i].name;
    curMasks().splice(i,1);
    if(activeMaskId===id)activeMaskId=null;
    renderMaskUI(); scheduleDraw();
    flash(nm+' removed');
  };

  window.feToggleMaskProp=function(prop){
    const m=curMask(); if(!m)return;
    pushHistory();
    m[prop]=!m[prop];
    renderMaskUI(); scheduleDraw();
  };

  window.feToggleMaskOverlay=function(){
    maskOverlayOn=!maskOverlayOn;
    renderMaskUI(); scheduleDraw();
  };

  window.feSetMaskProp=function(prop,val){
    const m=curMask(); if(!m)return;
    if(prop==='opacity'){m.opacity=parseFloat(val)||0;syncSlider('mp-opacity',m.opacity,0,100);scheduleDraw();return;}
    const comp=activeComp(); if(!comp)return;
    comp[prop]=parseFloat(val)||0;
    invalidateMaskCache();
    if(prop==='hue'){const sw=document.getElementById('fe-hue-swatch');if(sw)sw.style.background='hsl('+comp[prop]+',72%,52%)';}
    const a=MASK_PROPS.find(x=>x.key===prop)||{key:'feather',min:0,max:100};
    syncSlider('mp-'+prop,comp[prop],a.min,a.max);
    scheduleDraw();
  };

  window.feSetMaskAdj=function(key,val){
    const m=curMask(); if(!m)return;
    m.adj[key]=parseInt(val,10)||0;
    const a=ADJUSTMENTS.find(x=>x.key===key);
    if(a)syncSlider('ma-'+key,m.adj[key],a.min,a.max);
    const row=document.getElementById('row-ma-'+key);
    if(row)row.classList.toggle('changed',m.adj[key]!==0);
    scheduleDraw();
  };

  window.feResetMaskAdj=function(){
    const m=curMask(); if(!m)return;
    pushHistory();
    MASK_ADJ.forEach(a=>m.adj[a.key]=0);
    renderMaskUI(); scheduleDraw();
    flash('Mask adjustments cleared');
  };

  window.feAddComponent=function(type,mode){
    const m=curMask(); if(!m)return;
    pushHistory();
    normaliseMask(m);
    const c=blankComponent(type,mode||'add');
    m.components.push(c);
    activeCompId=c.cid;
    fitDefaultToFrame(c);
    eyedropMode=(type==='lum'||type==='color'||type==='depth');
    invalidateMaskCache();
    renderMaskUI(); scheduleDraw();
    const lbl=(COMPONENT_MODES.find(x=>x.id===c.mode)||{}).name||'Add';
    const hint={linear:'drag on the photo',radial:'drag on the photo',brush:'paint on the photo',
                lum:'tap a tone on the photo',color:'tap a colour on the photo',
                object:'tap it on the photo',depth:'tap a distance on the photo'}[type];
    flash(lbl+' '+((MASK_TYPES.find(t=>t.id===type)||{}).name||type).toLowerCase()+(hint?' \u2014 '+hint:''));
  };

  window.feSelectComponent=function(cid){
    activeCompId=cid;
    renderMaskUI(); scheduleDraw();
  };

  window.feSetComponentMode=function(cid,mode){
    const m=curMask(); if(!m)return;
    const c=m.components.find(x=>x.cid===cid); if(!c)return;
    pushHistory();
    c.mode=mode;
    invalidateMaskCache();
    renderMaskUI(); scheduleDraw();
  };

  window.feDeleteComponent=function(cid,ev){
    if(ev)ev.stopPropagation();
    const m=curMask(); if(!m)return;
    if(m.components.length<=1){flash('A mask needs at least one part');return;}
    pushHistory();
    const i=m.components.findIndex(x=>x.cid===cid);
    m.components.splice(i,1);
    if(activeCompId===cid)activeCompId=m.components[0].cid;
    invalidateMaskCache();
    renderMaskUI(); scheduleDraw();
  };

  window.feDuplicateMask=function(id,ev){
    if(ev)ev.stopPropagation();
    const i=curMasks().findIndex(m=>m.id===id); if(i<0)return;
    pushHistory();
    const copy=JSON.parse(JSON.stringify(curMasks()[i]));
    copy.id='m'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
    copy.components.forEach(c=>c.cid='c'+Math.random().toString(36).slice(2,8));
    copy.name=copy.name.replace(/ copy.*$/,'')+' copy';
    curMasks().splice(i+1,0,copy);
    activeMaskId=copy.id; activeCompId=copy.components[0].cid;
    renderMaskUI(); scheduleDraw();
    flash('Duplicated');
  };

  window.feSetOverlayStyle=function(v){
    maskOverlayStyle=v; maskOverlayOn=true;
    renderMaskUI(); scheduleDraw();
  };
  window.feRedrawComponent=function(){
    const c=activeComp(); if(!c)return;
    c.placed=false;
    renderMaskUI();
    flash('Drag on the photo to redraw \u2014 or tap to move it');
  };
  window.feEyedrop=function(){
    eyedropMode=!eyedropMode;
    if(canvasEl)canvasEl.style.cursor=eyedropMode?'crosshair':'default';
    renderMaskUI(); scheduleDraw();
    if(eyedropMode)flash('Tap the photo to sample');
  };

  window.feBrushMode=function(erase){
    brushErase=!!erase;
    renderMaskUI();
  };
  // Snap to edges, for the part in hand (a mask of one part, so usually all of it)
  window.feToggleSnap=function(){
    const c=activeComp(); if(!c||!canSnap(c.type))return;
    pushHistory();
    c.snap=!partSnaps(c);
    renderMaskUI(); scheduleDraw();
  };

  // ── The AI parts' controls ──
  // How the selection in hand is getting on. Only the words and the bar change
  // as it does: rebuilding the pane would drop a slider being dragged
  function syncSelUI(){
    const box=document.getElementById('mask-ai');
    if(!box)return;
    const m=curMask(), c=m?activeComp():null;
    box.hidden=!c||!isAiPart(c.type);
    if(box.hidden)return;
    const e=selFor(queue[queueIdx],c), kind=selKind(c), st=e?e.state:'tap', tap=COARSE?'Tap':'Click';
    const el=id=>document.getElementById('mask-ai-'+id);
    el('prog').hidden=st!=='busy';
    if(st==='busy'){el('bar').style.width=Math.round((e.frac||0)*100)+'%';el('step').textContent=e.text;}
    // something to add to or take from: also when no subject was found at all
    const fix=canFix(c.type)&&(st==='ready'||st==='none'||(st==='busy'&&!!selFixes(c)));
    if(!fix||(fixPart&&fixPart!==c.cid)){fixMode=null;fixPart=null;}
    el('fix').hidden=!fix;
    ['add','out'].forEach(k=>{const b=document.getElementById('mask-fix-'+k);b.classList.toggle('on',fixMode===k);b.setAttribute('aria-pressed',String(fixMode===k));});
    const msg=st==='failed'?e.err
      :fixMode&&st!=='busy'?(selFixes(c)&&e.missed?e.missed+'.'
        :tap+(fixMode==='add'?' a part that was missed':' a part that shouldn\u2019t be selected')+(selFixes(c)?', or the same spot again for more or less of it.':'.'))
      :st==='none'?SEL_TEXT[kind].none
      :st==='busy'?(/^Downloading/.test(e.text)?'Only this first time: it stays on this device, and your photo is never uploaded. You can carry on editing.':'')
      :st==='tap'?tap+' what you want to select on the photo.'
      :kind==='object'?(e.maps.length>1?tap+' it again for more or less of it, or '+tap.toLowerCase()+' something else.':tap+' something else to select that instead.')
      :kind==='depth'?'0 is the nearest thing in the photo, 100 the farthest.'
      :kind==='subject'?'Missing a part, or too much? Put it right below. For something else entirely, use Object and '+tap.toLowerCase()+' it.':'';
    el('msg').hidden=!msg; el('msg').textContent=msg;
    el('msg').classList.toggle('bad',st==='failed');
    el('retry').hidden=st!=='failed';
    el('pick').hidden=!(st==='none'&&kind!=='object');
  }
  function selSay(){syncSelUI();if(healTaps.length)syncHealUI();}
  function selDone(e){
    const c=currentTab==='mask'&&curMask()?activeComp():null;
    syncSelUI(); scheduleDraw();
    if(!c||!isAiPart(c.type)||selKey(c)!==e.key)return;
    if(e.state==='ready'){haptic(8);if(e.missed)flash(e.missed,2400);}
    else flash({none:{subject:'No clear subject found',sky:'No sky found',object:'Nothing to outline there'}[e.kind]||'',failed:'That didn\u2019t work \u2014 try again'}[e.state],2400);
  }
  // Add or take out: taps on the photo put the selection right until it is
  // switched off, or another part or tab is chosen
  let fixMode=null, fixPart=null;
  window.feFixMode=function(mode){
    const c=activeComp(); if(!c||!canFix(c.type))return;
    fixMode=fixMode===mode?null:mode; fixPart=fixMode?c.cid:null;
    eyedropMode=false; syncSelUI(); scheduleOverlay();
  };
  // Add always means more of the photo gets this mask's edits, and take out
  // less, however the mask is turned round: Background is the subject's
  // opposite, an inverted or subtracted part is another
  function fixAt(m,c,f){
    const o=frameToOrig(f.x,f.y);
    if(!(o.u>=0&&o.u<=1&&o.v>=0&&o.v<=1))return;
    const turned=(m.invert?1:0)+(c.type==='background'?1:0)+(c.mode==='subtract'?1:0), on=(fixMode==='add')===(turned%2===0)?1:0;
    const taps=(c.taps||[]).slice(), last=taps[taps.length-1], at=last&&origToFrame(last.u,last.v);
    if(taps.length>=40){flash('That is as many taps as one selection takes');return;}
    pushHistory();
    if(at&&last.on===on&&Math.hypot(f.x-at.x,f.y-at.y)<=(COARSE?22:12))taps[taps.length-1]=Object.assign({},last,{lv:(last.lv||0)+1});
    else taps.push({u:o.u,v:o.v,on,lv:0});
    c.taps=taps;
    haptic(8); syncSelUI(); scheduleDraw();
  }
  window.feAiRetry=function(){
    const item=queue[queueIdx], c=activeComp(), e=c&&selFor(item,c);
    if(!e||e.state!=='failed')return;
    item._sel.delete(e.key);
    syncSelUI(); scheduleDraw();
  };
  // nothing found: turn the part into an Object, to be tapped
  window.feAiPick=function(){
    const m=curMask(), c=activeComp(); if(!c)return;
    pushHistory();
    if(m.components.length===1){
      // everything but the subject is now everything but what you tap
      if(c.type==='background')m.invert=!m.invert;
      m.type='object'; m.name='Object';
    }
    Object.assign(c,{type:'object',u:null,v:null,lv:0,taps:[]});
    renderMaskUI(); scheduleDraw();
    flash((COARSE?'Tap':'Click')+' what you want on the photo');
  };
  // whether the AI is on this device already; until it is, the row says what it costs
  let aiHere=null;
  function syncAiNote(){
    const n=document.getElementById('mask-ai-note');
    if(n)n.hidden=!!(aiHere||ai.sess.samDec);
    if(aiHere!==null)return;
    aiHere=false;
    if(typeof caches!=='undefined')
      caches.match(AI_MODELS.samDec.url,{cacheName:AI_CACHE}).then(r=>{aiHere=!!r;syncAiNote();if(aiHere&&currentTab==='heal')syncHealUI();}).catch(()=>{});
  }
  // Runs fn where a press ends, when it was a tap: not a drag, nor the first
  // finger of a pinch
  function tapOnPhoto(e,isTouch,fn){
    const x=e.clientX, y=e.clientY, ends=isTouch?['touchend','touchcancel']:['mouseup'];
    const stop=()=>{ends.forEach(t=>window.removeEventListener(t,end,true));window.removeEventListener('touchstart',more,true);};
    const more=ev=>{if(ev.touches&&ev.touches.length>1)stop();};
    const end=ev=>{
      stop();
      const t=isTouch?ev.changedTouches&&ev.changedTouches[0]:ev;
      if(t&&ev.type!=='touchcancel'&&Math.hypot(t.clientX-x,t.clientY-y)<=(isTouch?12:5))fn(framePt({clientX:x,clientY:y}));
    };
    ends.forEach(t=>window.addEventListener(t,end,true));
    if(isTouch)window.addEventListener('touchstart',more,true);
  }
  // A tap for an Object part: what is there is selected; on the same spot
  // again, the next size of it
  function pickObjectAt(c,f){
    const o=frameToOrig(f.x,f.y);
    if(!(o.u>=0&&o.u<=1&&o.v>=0&&o.v<=1))return;
    const e=c.u==null?null:selFor(queue[queueIdx],c), at=c.u==null?null:origToFrame(c.u,c.v);
    pushHistory();
    if(e&&e.state==='ready'&&e.maps.length>1&&Math.hypot(f.x-at.x,f.y-at.y)<=(COARSE?22:12))c.lv=(c.lv||0)+1;
    else{c.u=o.u;c.v=o.v;c.lv=0;c.taps=[];}
    haptic(8);
    syncSelUI(); scheduleDraw();
  }
  // A glow where the AI is working, breathing until it has its answer
  function drawWorking(g,p){
    const t=(performance.now()%1400)/1400, k=0.5-0.5*Math.cos(t*Math.PI*2), r=22+10*k;
    const gl=g.createRadialGradient(p.x,p.y,0,p.x,p.y,r);
    gl.addColorStop(0,'rgba(255,255,255,'+(0.75-0.25*k).toFixed(3)+')');
    gl.addColorStop(0.35,'rgba(255,255,255,'+(0.4-0.15*k).toFixed(3)+')');
    gl.addColorStop(1,'rgba(255,255,255,0)');
    g.save(); g.fillStyle=gl; g.beginPath(); g.arc(p.x,p.y,r,0,Math.PI*2); g.fill(); g.restore();
  }

  // Shape-specific controls, per mask type
  const MASK_PROPS_BY_TYPE={
    linear:[{key:'feather',name:'Feather',min:0,max:100}],
    radial:[{key:'feather',name:'Feather',min:0,max:100}],
    brush: [{key:'size',name:'Brush size',min:2,max:60,scale:0.01},
            {key:'feather',name:'Softness',min:0,max:100},
            {key:'flow',name:'Flow',min:5,max:100}],
    lum:   [{key:'lo',name:'From',min:0,max:100},{key:'hi',name:'To',min:0,max:100},
            {key:'soft',name:'Falloff',min:1,max:60}],
    color: [{key:'hue',name:'Hue',min:0,max:359},{key:'range',name:'Range',min:2,max:120},
            {key:'soft',name:'Falloff',min:1,max:90}],
    depth: [{key:'near',name:'From',min:0,max:100},{key:'far',name:'To',min:0,max:100},
            {key:'soft',name:'Falloff',min:1,max:60}],
  };
  ['subject','background','sky','object'].forEach(t=>{MASK_PROPS_BY_TYPE[t]=[{key:'grow',name:'Edge',min:-50,max:50},{key:'feather',name:'Feather',min:0,max:100}];});
  let MASK_PROPS=[];

  function renderMaskUI(){
    const list=document.getElementById('fe-mask-list');
    const body=document.getElementById('fe-mask-body');
    if(!list||!body)return;
    const masks=curMasks();

    list.innerHTML=masks.length?'':'<span class="fe-mask-empty">No masks yet — add one below</span>';
    masks.forEach(m=>{
      const b=document.createElement('button');
      b.type='button';
      b.className='mask-chip'+(m.id===activeMaskId?' active':'')+(m.hidden?' off':'');
      b.onclick=()=>window.feSelectMask(m.id);
      b.innerHTML='<span class="mask-chip-dot" data-t="'+m.type+'"></span>'+
                  '<span class="mask-chip-name"></span>'+
                  (maskIsEdited(m)?'<span class="mask-chip-edited"></span>':'');
      b.querySelector('.mask-chip-name').textContent=m.name;
      const dup=document.createElement('span');
      dup.className='mask-chip-dup'; dup.textContent='\u29c9'; dup.title='Duplicate';
      dup.onclick=ev=>window.feDuplicateMask(m.id,ev);
      b.appendChild(dup);
      const x=document.createElement('span');
      x.className='mask-chip-del'; x.textContent='\u00d7';
      x.onclick=ev=>window.feDeleteMask(m.id,ev);
      b.appendChild(x);
      list.appendChild(b);
    });

    syncAiNote();
    const m=curMask();
    if(!m){ body.innerHTML=''; body.classList.remove('has-mask'); return; }
    normaliseMask(m);
    body.classList.add('has-mask');
    const comp=activeComp();
    MASK_PROPS=MASK_PROPS_BY_TYPE[comp?comp.type:m.type]||[];

    const sliderRow=(idp,key,name,val,min,max,handler,step)=>`
      <div class="adj-row" id="row-${idp}${key}">
        <span class="adj-name" data-reset-key="${idp}${key}">${name}</span>
        <div class="adj-track">
          <div class="adj-rail"><div class="adj-fill" id="fill-${idp}${key}"></div></div>
          <input type="range" min="${min}" max="${max}" step="${step||1}" value="${val}" id="slider-${idp}${key}"
                 oninput="${handler}('${key}',this.value)" onpointerdown="feGestureStart()" onchange="feCommit()"
                 aria-label="${name}">
          <div class="adj-thumb" id="thumb-${idp}${key}"></div>
        </div>
        <span class="adj-val" id="val-${idp}${key}">${val}</span>
      </div>`;

    body.innerHTML=`
      <div class="fe-comp-strip">
        ${m.components.map((c,i)=>`
          <button type="button" class="comp-chip${c.cid===activeCompId?' active':''} mode-${c.mode}"
                  onclick="feSelectComponent('${c.cid}')">
            <span class="comp-mode">${i===0?'\u25cf':(c.mode==='subtract'?'\u2212':(c.mode==='intersect'?'\u2229':'+'))}</span>
            ${(MASK_TYPES.find(t=>t.id===c.type)||{}).name||c.type}
            ${m.components.length>1?`<span class="comp-del" onclick="feDeleteComponent('${c.cid}',event)">\u00d7</span>`:''}
          </button>`).join('')}
        <span class="comp-add-wrap">
          <select class="comp-add" onchange="if(this.value){const v=this.value.split('|');feAddComponent(v[1],v[0]);this.value='';}">
            <option value="">+ Part</option>
            <optgroup label="Add">
              ${MASK_TYPES.map(t=>`<option value="add|${t.id}">Add ${t.name}</option>`).join('')}
            </optgroup>
            <optgroup label="Subtract">
              ${MASK_TYPES.map(t=>`<option value="subtract|${t.id}">Subtract ${t.name}</option>`).join('')}
            </optgroup>
            <optgroup label="Intersect">
              ${MASK_TYPES.map(t=>`<option value="intersect|${t.id}">Intersect ${t.name}</option>`).join('')}
            </optgroup>
          </select>
        </span>
      </div>
      <div class="fe-mask-tools">
        <button type="button" class="fe-reset-btn${m.invert?' on':''}" onclick="feToggleMaskProp('invert')">Invert</button>
        <button type="button" class="fe-reset-btn${m.hidden?' on':''}" onclick="feToggleMaskProp('hidden')">${m.hidden?'Hidden':'Visible'}</button>
        <button type="button" class="fe-reset-btn${maskOverlayOn?' on':''}" onclick="feToggleMaskOverlay()" title="Show the mask (O)">Overlay</button>
        <select class="comp-add" onchange="feSetOverlayStyle(this.value)" aria-label="How the mask is shown" title="Shift+O cycles">
          <option value="tint"${maskOverlayStyle==='tint'?' selected':''}>Red tint</option>
          <option value="onblack"${maskOverlayStyle==='onblack'?' selected':''}>Photo on black</option>
          <option value="mask"${maskOverlayStyle==='mask'?' selected':''}>Mask only</option>
        </select>
        <button type="button" class="fe-reset-btn" onclick="feResetMaskAdj()">Clear</button>
        ${comp&&(comp.type==='linear'||comp.type==='radial')?`<button type="button" class="fe-reset-btn${comp.placed===false?' on':''}" onclick="feRedrawComponent()">Redraw</button>`:''}
        ${comp&&(comp.type==='lum'||comp.type==='color'||comp.type==='depth')?`<button type="button" class="fe-reset-btn${eyedropMode?' on':''}" onclick="feEyedrop()">Pick from photo</button>`:''}
        ${comp&&canSnap(comp.type)?`<button type="button" class="fe-reset-btn${partSnaps(comp)?' on':''}" onclick="feToggleSnap()" aria-pressed="${partSnaps(comp)}" title="Make this part\u2019s edge follow the edges in the photo">Snap to edges</button>`:''}
        ${comp&&comp.type==='color'?`<span class="hue-swatch" id="fe-hue-swatch" style="background:hsl(${comp.hue},72%,52%)"></span>`:''}
        ${comp&&comp.type==='brush'?`<span class="fe-brush-modes">
          <button type="button" class="fe-reset-btn${!brushErase?' on':''}" onclick="feBrushMode(false)">Paint</button>
          <button type="button" class="fe-reset-btn${brushErase?' on':''}" onclick="feBrushMode(true)">Erase</button>
        </span>`:''}
      </div>
      <div class="mask-ai" id="mask-ai" hidden>
        <div class="lens-progress" id="mask-ai-prog" hidden><div class="lens-bar"><span id="mask-ai-bar"></span></div>
          <span class="lens-progress-text" id="mask-ai-step"></span></div>
        <p class="mask-ai-msg" id="mask-ai-msg" aria-live="polite" hidden></p>
        <button type="button" class="fe-reset-btn" id="mask-ai-retry" onclick="feAiRetry()" hidden>Try again</button>
        <button type="button" class="fe-reset-btn" id="mask-ai-pick" onclick="feAiPick()" hidden>Pick it with Object</button>
        <span class="mask-fix" id="mask-ai-fix" hidden>
          <button type="button" class="fe-reset-btn" id="mask-fix-add" onclick="feFixMode('add')" aria-pressed="false" title="Tap a part that was missed">+ Add a part</button>
          <button type="button" class="fe-reset-btn" id="mask-fix-out" onclick="feFixMode('out')" aria-pressed="false" title="Tap a part that shouldn\u2019t be selected">\u2212 Take a part out</button>
        </span>
      </div>
      <div class="fe-mask-shape">
        ${MASK_PROPS.map(pr=>{
          let v=comp?comp[pr.key]:0;
          if(pr.scale)v=Math.round(v/pr.scale);
          return sliderRow('mp-',pr.key,pr.name,v,pr.min,pr.max,'feSetMaskProp');
        }).join('')}

        ${sliderRow('mp-','opacity','Opacity',m.opacity==null?100:m.opacity,0,100,'feSetMaskProp')}
      </div>
      <div class="fe-mask-adj-head"><span>Adjustments for this mask</span></div>
      <div class="fe-adjust-grid">
        ${MASK_ADJ.map(a=>
          sliderRow('ma-',a.key,a.name,m.adj[a.key]||0,a.min,a.max,'feSetMaskAdj')).join('')}
      </div>`;

    MASK_PROPS.forEach(pr=>{
      let v=comp?comp[pr.key]:0; if(pr.scale)v=Math.round(v/pr.scale);
      syncSlider('mp-'+pr.key,v,pr.min,pr.max);
    });

    syncSlider('mp-opacity',m.opacity==null?100:m.opacity,0,100);
    MASK_ADJ.forEach(a=>{
      syncSlider('ma-'+a.key,m.adj[a.key]||0,a.min,a.max);
      const row=document.getElementById('row-ma-'+a.key);
      if(row)row.classList.toggle('changed',(m.adj[a.key]||0)!==0);
    });
    attachSliders(body);
    attachLongPressReset(body);
    syncSelUI();
    const tab=document.getElementById('fe-tab-mask');
    if(tab)tab.classList.toggle('edited',masks.some(maskIsEdited));
  }

  // brush size is stored 0..1 but presented as a percentage
  const _setMaskProp=window.feSetMaskProp;
  window.feSetMaskProp=function(prop,val){
    const m=curMask(); if(!m)return;
    const pr=MASK_PROPS.find(x=>x.key===prop);
    if(pr&&pr.scale){
      const comp=activeComp(); if(!comp)return;
      comp[prop]=(parseFloat(val)||0)*pr.scale;
      syncSlider('mp-'+prop,parseFloat(val)||0,pr.min,pr.max);
      scheduleDraw();
      return;
    }
    _setMaskProp(prop,val);
  };


  // ── On-canvas mask handles ───────────────────
  // Geometry lives in PHOTO coordinates (0..1 across the source image), so a
  // mask stays on its subject when the photo is later re-cropped, zoomed,
  // straightened or flipped. These helpers convert between the preview frame
  // (CSS px) and the photo, through the same placement the renderer uses.
  const HANDLE_R=7;                 // drawn size of a pin, CSS px
  const HIT_MOUSE=11, HIT_TOUCH=24; // a finger needs a 48px target; a mouse does not
  const TAP_SLOP=6;                 // movement below this is a tap, not a drag
  let activeCompId=null, handleDrag=null, brushCursor=null, eyedropMode=false;

  function activeComp(){
    const m=curMask(); if(!m)return null;
    normaliseMask(m);
    return m.components.find(c=>c.cid===activeCompId)||m.components[0]||null;
  }

  function framePt(e){
    const r=canvasEl.getBoundingClientRect();
    return {x:(e.clientX-r.left)/r.width*dispW, y:(e.clientY-r.top)/r.height*dispH};
  }
  function frameToImg(fx,fy){
    const P=placement(1);
    const dx=fx-P.cx, dy=fy-P.cy, c=Math.cos(-P.rot), s=Math.sin(-P.rot);
    const x=(dx*c-dy*s)*(P.fh||1), y=(dx*s+dy*c)*(P.fv||1);
    return {ix:x+P.w/2, iy:y+P.h/2, u:(x+P.w/2)/P.w, v:(y+P.h/2)/P.h, P};
  }
  function imgToFrame(ix,iy){
    const P=placement(1);
    const x=(ix-P.w/2)*(P.fh||1), y=(iy-P.h/2)*(P.fv||1), c=Math.cos(P.rot), s=Math.sin(P.rot);
    return {x:P.cx+x*c-y*s, y:P.cy+x*s+y*c};
  }
  // Point on an ellipse, in photo px, given offsets along its own axes
  function ellipsePt(comp,P,ax,ay){
    const a=comp.mrot||0, c=Math.cos(a), s=Math.sin(a);
    return {ix:comp.mcx*P.w+ax*c-ay*s, iy:comp.mcy*P.h+ax*s+ay*c};
  }

  function handlePoints(comp){
    if(!comp||!imgEl)return [];
    const P=placement(1);
    if(comp.type==='linear'){
      const p1=imgToFrame(comp.x1*P.w,comp.y1*P.h), p2=imgToFrame(comp.x2*P.w,comp.y2*P.h);
      return [{id:'p1',...p1},{id:'p2',...p2},{id:'mid',x:(p1.x+p2.x)/2,y:(p1.y+p2.y)/2}];
    }
    if(comp.type==='radial'){
      const ry=comp.ry*P.h;
      const at=(ax,ay)=>{const q=ellipsePt(comp,P,ax,ay);return imgToFrame(q.ix,q.iy);};
      return [{id:'mid',...at(0,0)},{id:'ex',...at(comp.rx*P.w,0)},
              {id:'ey',...at(0,-ry)},{id:'rot',...at(0,-ry-26)}];
    }
    return [];
  }

  function strokeTwice(g){
    g.strokeStyle='rgba(0,0,0,.55)'; g.lineWidth=2.6; g.stroke();
    g.strokeStyle='rgba(255,255,255,.92)'; g.lineWidth=1.15; g.stroke();
  }

  function drawBrushCursor(g,comp){
    const R=Math.max(1.5,comp.size*Math.min(dispW,dispH)*0.5);
    const inner=R*Math.max(0,1-Math.max(0.04,comp.feather/100));
    g.save();
    g.beginPath(); g.arc(brushCursor.x,brushCursor.y,R,0,Math.PI*2); strokeTwice(g);
    if(inner>2){
      g.setLineDash([3,3]);
      g.beginPath(); g.arc(brushCursor.x,brushCursor.y,inner,0,Math.PI*2); strokeTwice(g);
      g.setLineDash([]);
    }
    // a minus sign makes erase mode impossible to miss
    if(brushErase){
      g.beginPath(); g.moveTo(brushCursor.x-5,brushCursor.y); g.lineTo(brushCursor.x+5,brushCursor.y);
      strokeTwice(g);
    }
    g.restore();
  }

  function drawMaskHandles(){
    if(currentTab!=='mask')return;
    // Hidden while an adjustment slider is dragged, so the result can be judged;
    // always visible while the mask itself is being shaped.
    if(drafting&&!maskDragging)return;
    const comp=activeComp(); if(!comp||!imgEl)return;
    const g=ctx;
    if(comp.type==='brush'){ if(brushCursor&&!eyedropMode)drawBrushCursor(g,comp); return; }
    if(selFixes(comp)){
      const busy=selFor(queue[queueIdx],comp).state==='busy';
      if(busy&&comp.type!=='object')scheduleOverlay();
      comp.taps.forEach((t,i)=>{
        const p=origToFrame(t.u,t.v);
        if(busy&&i===comp.taps.length-1){drawWorking(g,p);return;}
        // a plus where something was added, a minus where it was taken out
        g.save(); g.beginPath(); g.arc(p.x,p.y,6.5,0,Math.PI*2); g.fillStyle=t.on?'rgba(154,204,138,.95)':'rgba(236,180,160,.95)';
        g.strokeStyle='rgba(0,0,0,.6)'; g.lineWidth=1.5; g.fill(); g.stroke();
        g.strokeStyle='#15180f'; g.beginPath(); g.moveTo(p.x-3,p.y); g.lineTo(p.x+3,p.y); if(t.on){g.moveTo(p.x,p.y-3);g.lineTo(p.x,p.y+3);} g.stroke(); g.restore();
      });
    }
    if(comp.type==='object'&&comp.u!=null){
      const e=selFixes(comp)?{state:selFor(queue[queueIdx],comp).state==='busy'?'fixing':'ready'}:selFor(queue[queueIdx],comp), p=origToFrame(comp.u,comp.v);
      if(e.state==='fixing')scheduleOverlay();
      if(e.state==='busy'){drawWorking(g,p);scheduleOverlay();}
      else{g.save();g.beginPath();g.arc(p.x,p.y,4,0,Math.PI*2);g.fillStyle='rgba(154,204,138,.95)';g.strokeStyle='rgba(0,0,0,.6)';g.lineWidth=1.5;g.fill();g.stroke();g.restore();}
      return;
    }
    if(comp.type!=='linear'&&comp.type!=='radial')return;
    const pts=handlePoints(comp), byId=id=>pts.find(p=>p.id===id);
    const placeholder=comp.placed===false;   // dashed, no pins: "drag to draw"
    g.save();
    g.setLineDash([]);

    if(comp.type==='linear'){
      const p1=byId('p1'), p2=byId('p2'), mid=byId('mid');
      const dx=p2.x-p1.x, dy=p2.y-p1.y, len=Math.hypot(dx,dy)||1;
      const nx=-dy/len, ny=dx/len, L=Math.max(dispW,dispH)*2;
      const guide=(p,dash)=>{
        g.setLineDash(dash||[]);
        g.beginPath(); g.moveTo(p.x-nx*L,p.y-ny*L); g.lineTo(p.x+nx*L,p.y+ny*L); strokeTwice(g);
      };
      guide(p1,[5,4]); guide(p2,[5,4]); guide(mid,placeholder?[5,4]:null);
      g.setLineDash([]);
      g.beginPath(); g.moveTo(p1.x,p1.y); g.lineTo(p2.x,p2.y); strokeTwice(g);
    }else{
      const P=placement(1);
      g.save();
      g.translate(P.cx,P.cy); if(P.rot)g.rotate(P.rot); g.scale(P.fh||1,P.fv||1);
      g.translate(-P.w/2,-P.h/2);
      g.translate(comp.mcx*P.w,comp.mcy*P.h); if(comp.mrot)g.rotate(comp.mrot);
      g.beginPath();
      g.ellipse(0,0,Math.max(2,comp.rx*P.w),Math.max(2,comp.ry*P.h),0,0,Math.PI*2);
      g.restore();
      if(placeholder)g.setLineDash([6,5]);
      strokeTwice(g);
      g.setLineDash([]);
      if(!placeholder){
        const ey=byId('ey'), rp=byId('rot');
        g.beginPath(); g.moveTo(ey.x,ey.y); g.lineTo(rp.x,rp.y); strokeTwice(g);
      }
    }

    if(placeholder){ g.restore(); return; }
    pts.forEach(pt=>{
      const isMid=pt.id==='mid';
      g.beginPath(); g.arc(pt.x,pt.y,isMid?HANDLE_R:HANDLE_R-1.5,0,Math.PI*2);
      g.fillStyle=isMid?'rgba(154,204,138,.95)':'rgba(255,255,255,.95)';
      g.strokeStyle='rgba(0,0,0,.6)'; g.lineWidth=1.5;
      g.fill(); g.stroke();
    });
    g.restore();
  }

  // Which handle is under the pointer. The NEAREST one wins: with a finger-
  // sized radius, pins on a small ellipse overlap, and first-match picked the
  // wrong one.
  function maskHitTest(e,isTouch){
    const comp=activeComp(); if(!comp||!imgEl)return null;
    const f=framePt(e), radius=isTouch?HIT_TOUCH:HIT_MOUSE;
    let best=null, bestD=Infinity;
    handlePoints(comp).forEach(pt=>{
      const d=Math.hypot(f.x-pt.x,f.y-pt.y);
      if(d<=radius&&d<bestD){best=pt;bestD=d;}
    });
    if(best)return {comp,handle:best.id};
    if(comp.type==='radial'){
      // anywhere inside the ellipse moves it
      const I=frameToImg(f.x,f.y), a=comp.mrot||0;
      const dx=I.ix-comp.mcx*I.P.w, dy=I.iy-comp.mcy*I.P.h;
      const lx=dx*Math.cos(-a)-dy*Math.sin(-a), ly=dx*Math.sin(-a)+dy*Math.cos(-a);
      const rx=Math.max(1,comp.rx*I.P.w), ry=Math.max(1,comp.ry*I.P.h);
      if((lx*lx)/(rx*rx)+(ly*ly)/(ry*ry)<=1)return {comp,handle:'mid'};
    }
    if(comp.type==='linear'){
      // anywhere along the centre line moves it, as in Lightroom
      const pts=handlePoints(comp), p1=pts[0], p2=pts[1], mid=pts[2];
      const len=Math.hypot(p2.x-p1.x,p2.y-p1.y);
      if(len>1){
        const ux=(p2.x-p1.x)/len, uy=(p2.y-p1.y)/len;
        if(Math.abs((f.x-mid.x)*ux+(f.y-mid.y)*uy)<=radius*0.6)return {comp,handle:'mid'};
      }
    }
    return null;
  }

  function handleDragMove(e){
    if(!handleDrag)return;
    const {comp,handle,start}=handleDrag;
    const f=framePt(e), I=frameToImg(f.x,f.y), P=I.P;
    if(!start.moved&&Math.hypot(f.x-start.fx,f.y-start.fy)>=TAP_SLOP)start.moved=true;
    if(!start.moved)return;
    const du=I.u-start.u, dv=I.v-start.v;

    if(handle==='create'){
      if(comp.type==='linear'){ comp.x1=start.u; comp.y1=start.v; comp.x2=I.u; comp.y2=I.v; }
      else{
        comp.mcx=start.u; comp.mcy=start.v; comp.mrot=0;
        comp.rx=Math.max(0.01,Math.abs(I.ix-start.ix)/P.w);
        comp.ry=Math.max(0.01,Math.abs(I.iy-start.iy)/P.h);
      }
      return;
    }
    if(comp.type==='linear'){
      if(handle==='p1'){comp.x1=I.u;comp.y1=I.v;}
      else if(handle==='p2'){comp.x2=I.u;comp.y2=I.v;}
      else{comp.x1=start.x1+du;comp.y1=start.y1+dv;comp.x2=start.x2+du;comp.y2=start.y2+dv;}
      return;
    }
    if(handle==='mid'){comp.mcx=start.mcx+du;comp.mcy=start.mcy+dv;return;}
    const dx=I.ix-comp.mcx*P.w, dy=I.iy-comp.mcy*P.h;
    if(handle==='rot'){comp.mrot=Math.atan2(dy,dx)+Math.PI/2;return;}
    const a=comp.mrot||0;
    const lx=dx*Math.cos(-a)-dy*Math.sin(-a), ly=dx*Math.sin(-a)+dy*Math.cos(-a);
    if(handle==='ex')comp.rx=Math.max(0.01,Math.abs(lx)/P.w);
    else comp.ry=Math.max(0.01,Math.abs(ly)/P.h);
  }

  // A freshly added shape should appear inside what you can actually see,
  // whatever the current zoom and rotation.
  function fitDefaultToFrame(comp){
    if(!imgEl||!dispW)return;
    const P=placement(1);
    if(comp.type==='radial'){
      const C=frameToImg(dispW/2,dispH/2), r=Math.min(dispW,dispH)*0.3;
      comp.mcx=C.u; comp.mcy=C.v; comp.rx=r/P.w; comp.ry=r/P.h; comp.mrot=0;
    }else if(comp.type==='linear'){
      const a=frameToImg(dispW/2,dispH*0.08), b=frameToImg(dispW/2,dispH*0.5);
      comp.x1=a.u; comp.y1=a.v; comp.x2=b.u; comp.y2=b.v;
    }
  }

  // ── Eyedropper for range masks ──
  // Samples the photo with the global edits applied, which is exactly what
  // range masks select from.
  function sampleBase(fx,fy){
    const c=newCanvas(Math.round(dispW),Math.round(dispH)), g=c.getContext('2d',RF);
    renderBase(g,dispW,dispH,devPlacement(1),effective(edits));
    const x0=Math.max(0,Math.min(c.width-5,Math.round(fx)-2));
    const y0=Math.max(0,Math.min(c.height-5,Math.round(fy)-2));
    const d=g.getImageData(x0,y0,5,5).data;
    let r=0,gg=0,b=0,n=0;
    for(let i=0;i<d.length;i+=4){r+=d[i];gg+=d[i+1];b+=d[i+2];n++;}
    return {r:r/n,g:gg/n,b:b/n};
  }
  function pickRangeFromPhoto(comp,f){
    if(comp.type==='depth'){
      const e=selFor(queue[queueIdx],comp), o=frameToOrig(f.x,f.y);
      if(!e||e.state!=='ready'){flash('Still measuring distances\u2026');return;}
      if(!(o.u>=0&&o.u<=1&&o.v>=0&&o.v<=1))return;
      pushHistory();
      const x=Math.min(e.mw-1,Math.floor(o.u*e.mw)), y=Math.min(e.mh-1,Math.floor(o.v*e.mh)), z=(1-e.maps[0].m[y*e.mw+x]/255)*100;
      comp.near=Math.max(0,Math.round(z-12)); comp.far=Math.min(100,Math.round(z+12));
      flash('Selecting what is about that far away');
      eyedropMode=false;
      return;
    }
    const s=sampleBase(f.x,f.y);
    if(comp.type==='lum'){
      pushHistory();
      const L=(0.2126*s.r+0.7152*s.g+0.0722*s.b)/255*100;
      comp.lo=Math.max(0,Math.round(L-12)); comp.hi=Math.min(100,Math.round(L+12));
      flash('Selecting tones around '+Math.round(L)+'% brightness');
    }else{
      const r=s.r/255,g=s.g/255,b=s.b/255, mx=Math.max(r,g,b), mn=Math.min(r,g,b), d=mx-mn;
      if(d<0.08){ flash('That spot is nearly grey \u2014 tap a more colourful area'); return; }
      pushHistory();
      let h=mx===r?60*(((g-b)/d)%6):mx===g?60*(((b-r)/d)+2):60*(((r-g)/d)+4);
      if(h<0)h+=360;
      comp.hue=Math.round(h);
      flash('Selecting hue '+comp.hue+'\u00b0');
    }
    eyedropMode=false;
    invalidateMaskCache();
  }

  // ── Placing and painting masks directly on the photo ──
  function maskPointerActive(){ return currentTab==='mask' && !!curMask(); }

  function maskPointerDown(e,isTouch){
    const m=curMask(); if(!m)return false;
    normaliseMask(m);
    const comp=activeComp(); if(!comp||!imgEl)return false;
    const f=framePt(e), I=frameToImg(f.x,f.y);

    if(fixMode&&canFix(comp.type)){handleDrag=null;tapOnPhoto(e,isTouch,p=>{if(fixMode)fixAt(m,comp,p);});return 'consumed';}
    if(comp.type==='object'){handleDrag=null;tapOnPhoto(e,isTouch,p=>pickObjectAt(comp,p));return 'consumed';}
    if(eyedropMode&&(comp.type==='lum'||comp.type==='color'||comp.type==='depth')){
      pickRangeFromPhoto(comp,f);
      handleDrag=null;
      renderMaskUI();
      return 'consumed';
    }
    const base={fx:f.x,fy:f.y,u:I.u,v:I.v,ix:I.ix,iy:I.iy,moved:false,
      x1:comp.x1,y1:comp.y1,x2:comp.x2,y2:comp.y2,mcx:comp.mcx,mcy:comp.mcy,rx:comp.rx,ry:comp.ry,mrot:comp.mrot};
    const shape=(comp.type==='linear'||comp.type==='radial');
    // Until a new shape is placed, every press draws it. The placeholder sits in
    // the middle of the frame, so letting presses inside it count as "move"
    // meant following the "drag to draw" prompt mostly just nudged it.
    if(shape&&comp.placed===false){
      pushHistory();
      handleDrag={comp,handle:'create',start:base};
      return true;
    }
    const hit=maskHitTest(e,isTouch);
    if(hit){ pushHistory(); handleDrag={comp,handle:hit.handle,start:base}; return true; }
    // A placed shape changes only through its handles. A miss used to throw
    // the whole mask away and start a zero-size one at the tap point.
    if(shape)return 'consumed';
    if(comp.type==='brush'){
      pushHistory();
      // The slider is relative to what you see, so zooming in gives a finer
      // brush; each stroke records its size relative to the photo.
      const sz=comp.size*Math.min(dispW,dispH)/Math.max(1,Math.min(I.P.w,I.P.h));
      comp.strokes.push({size:sz,flow:comp.flow,erase:brushErase,points:[{x:I.u,y:I.v}]});
      brushCursor=f;
      return true;
    }
    return 'consumed';   // range masks: nothing to drag here
  }

  function maskPointerMove(e){
    const comp=activeComp(); if(!comp)return false;
    if(handleDrag){ handleDragMove(e); return true; }
    if(comp.type==='brush'){
      const f=framePt(e), I=frameToImg(f.x,f.y), P=I.P;
      brushCursor=f;
      const st=comp.strokes[comp.strokes.length-1];
      if(st){
        const last=st.points[st.points.length-1];
        // interpolate so a fast drag still paints a continuous line
        const dpx=Math.hypot((I.u-last.x)*P.w,(I.v-last.y)*P.h);
        const spacing=Math.max(0.5,(st.size*Math.min(P.w,P.h))*0.25);
        const n=Math.max(1,Math.ceil(dpx/spacing));
        for(let i=1;i<=n;i++)
          st.points.push({x:last.x+(I.u-last.x)*i/n, y:last.y+(I.v-last.y)*i/n});
      }
      return true;
    }
    return false;
  }

  function maskPointerUp(isTouch){
    if(handleDrag&&handleDrag.handle==='create'){
      const {comp,start}=handleDrag;
      if(!start.moved){
        // A tap rather than a drag: keep the shape, just centre it on the tap
        if(comp.type==='radial'){comp.mcx=start.u;comp.mcy=start.v;}
        else{
          const mu=(start.x1+start.x2)/2, mv=(start.y1+start.y2)/2;
          comp.x1=start.x1+(start.u-mu); comp.y1=start.y1+(start.v-mv);
          comp.x2=start.x2+(start.u-mu); comp.y2=start.y2+(start.v-mv);
        }
      }
      comp.placed=true;
    }
    handleDrag=null;
    if(isTouch)brushCursor=null;
  }

  function maskHover(e){
    if(!canvasEl)return;
    const r=canvasEl.getBoundingClientRect();
    const inside=e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom;
    const comp=inside?activeComp():null;
    let cursor='default';
    if(comp){
      if(eyedropMode||fixMode||comp.type==='brush'||comp.type==='object')cursor='crosshair';
      else if((comp.type==='linear'||comp.type==='radial')&&comp.placed===false)cursor='crosshair';
      else if(comp.type==='linear'||comp.type==='radial'){
        const hit=maskHitTest(e,false);
        cursor=hit?(hit.handle==='mid'?'move':'pointer'):(comp.placed===false?'crosshair':'default');
      }
    }
    canvasEl.style.cursor=cursor;
    const nb=(comp&&comp.type==='brush'&&!eyedropMode)?framePt(e):null;
    if(nb||brushCursor){brushCursor=nb;scheduleOverlay();}
  }

  // ══ HEAL UI ══════════════════════════════════
  // Paint to remove; tap a pin to pick a spot up again; drag a Heal or Clone
  // spot's dashed source circle to choose what it copies. Two fingers (or
  // Space / the middle button with a mouse) still zoom and pan. With Remove's
  // Object tool, a tap outlines the thing under it and removes that.
  let healTool='brush', healTaps=[];     // taps being outlined: {item,u,v,p}
  function healByTap(){return healMode==='remove'&&healTool==='object';}
  let healMode='remove', healSize=22, healFeather=40, healOpacity=100;
  let activeSpotId=null, showSpots=true, healStroke=null, healDrag=null, healCursor=null, healDragging=false;
  let spaceHeld=false;
  const PIN_R=6;

  function photoWH(){return {W:imgEl.naturalWidth,H:imgEl.naturalHeight};}
  function curGeo(){
    if(!geoActive(edits)||!queue[queueIdx])return null;
    const {W,H}=photoWH();
    return buildGeoCached(queue[queueIdx],edits,orientNow(),W,H);
  }
  // Frame (CSS px) to the ORIGINAL photo's 0..1 coordinates, through the
  // placement and, when it is on, the perspective warp
  function frameToOrig(fx,fy){
    const I=frameToImg(fx,fy), {W,H}=photoWH();
    let x=I.u*W-W/2, y=I.v*H-H/2;
    const g=curGeo(); if(g){const q=geoInv(g,x,y);x=q[0];y=q[1];}
    return {u:(x+W/2)/W, v:(y+H/2)/H};
  }
  function origToFrame(u,v){
    const {W,H}=photoWH();
    let x=u*W-W/2, y=v*H-H/2;
    const g=curGeo(); if(g){const o=geoToOut(g,x,y);x=o[0];y=o[1];}
    const P=placement(1);
    return imgToFrame((x+W/2)/W*P.w,(y+H/2)/H*P.h);
  }
  function viewZoom(){const g=curGeo();return scale*view.z/(g?g.z:1);}   // CSS px per photo px
  function brushRadiusCss(){
    return Math.min(dispW,dispH)*(0.005+0.16*Math.pow(healSize/100,1.5));
  }
  function spotRadiusCss(sp){const {W,H}=photoWH();return sp.size*Math.min(W,H)*viewZoom();}
  function curSpots(){return edits.heal||(edits.heal=[]);}
  function curSpot(){return curSpots().find(s=>s.id===activeSpotId)||null;}
  function spotOffset(sp){
    const {W,H}=photoWH();
    if(sp.src)return [sp.src[0]*W,sp.src[1]*H];
    const spots=curSpots(), i=spots.indexOf(sp);
    const R=i>=0?spotResult(queue[queueIdx],spots,i,true):null;
    return R&&R.off?R.off:null;
  }
  function spotPending(sp){
    const spots=curSpots(), i=spots.indexOf(sp);
    return sp.mode==='remove'&&i>=0&&!spotResult(queue[queueIdx],spots,i,true);
  }
  function distToFramePts(f,pts){
    if(pts.length===1)return Math.hypot(f.x-pts[0].x,f.y-pts[0].y);
    let best=Infinity;
    for(let i=0;i<pts.length-1;i++){
      const a=pts[i], b=pts[i+1], bx=b.x-a.x, by=b.y-a.y, L=bx*bx+by*by;
      let t=L>0?((f.x-a.x)*bx+(f.y-a.y)*by)/L:0; t=t<0?0:t>1?1:t;
      best=Math.min(best,Math.hypot(f.x-a.x-bx*t,f.y-a.y-by*t));
    }
    return best;
  }
  function spotFramePts(sp,off){
    const {W,H}=photoWH(), dx=off?off[0]/W:0, dy=off?off[1]/H:0;
    return sp.pts.map(p=>origToFrame(p[0]+dx,p[1]+dy));
  }
  function pinOf(sp){return origToFrame(sp.pts[0][0],sp.pts[0][1]);}
  // An outlined spot's rings on the frame, moved by off when it's its source
  function spotFrameRings(sp,off){
    const {W,H}=photoWH(), dx=off?off[0]/W:0, dy=off?off[1]/H:0;
    return sp.rings.map(a=>{const o=[];for(let i=0;i<a.length;i+=2)o.push(origToFrame(a[i]/10000+dx,a[i+1]/10000+dy));return o;});
  }
  // whether f is on a spot (or its source, off away), within slack px
  function onSpot(f,sp,off,slack){
    if(!sp.rings)return distToFramePts(f,spotFramePts(sp,off))<=Math.max(spotRadiusCss(sp),slack);
    return distRings(f.x,f.y,spotFrameRings(sp,off).map(r=>r.flatMap(p=>[p.x,p.y])))<=slack;
  }
  // a spot's shape: painted or outlined
  function spotShape(sp,off,fill,outline,dashed){
    if(!sp.rings){strokeShape(spotFramePts(sp,off),spotRadiusCss(sp),fill,outline,dashed);return;}
    ctx.save();
    ctx.lineJoin='round';
    ctx.beginPath();
    spotFrameRings(sp,off).forEach(r=>{r.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();});
    if(fill){ctx.fillStyle=fill;ctx.fill('evenodd');}
    if(outline){
      if(dashed)ctx.globalAlpha=0.8;
      ctx.strokeStyle='rgba(0,0,0,.55)'; ctx.lineWidth=3; ctx.stroke();
      ctx.strokeStyle=outline; ctx.lineWidth=1.5; ctx.stroke();
    }
    ctx.restore();
  }

  // An outline around a fat stroke: stroke it wide, punch out the inside
  let olCanvas=null;
  function strokeShape(pts,r,fill,outline,dashed){
    if(!pts.length)return;
    const path=()=>{ctx.beginPath();ctx.moveTo(pts[0].x,pts[0].y);
      if(pts.length===1)ctx.lineTo(pts[0].x+0.01,pts[0].y); else for(let i=1;i<pts.length;i++)ctx.lineTo(pts[i].x,pts[i].y);};
    ctx.save();
    ctx.lineCap='round'; ctx.lineJoin='round';
    if(fill){ctx.strokeStyle=fill; ctx.lineWidth=2*r; path(); ctx.stroke();}
    if(outline){
      const cw=canvasEl.width, ch=canvasEl.height;
      if(!olCanvas||olCanvas.width!==cw||olCanvas.height!==ch)olCanvas=newCanvas(cw,ch);
      const g=olCanvas.getContext('2d');
      g.setTransform(1,0,0,1,0,0); g.clearRect(0,0,cw,ch);
      g.setTransform(cw/dispW,0,0,ch/dispH,0,0);
      g.lineCap='round'; g.lineJoin='round';
      const gp=()=>{g.beginPath();g.moveTo(pts[0].x,pts[0].y);
        if(pts.length===1)g.lineTo(pts[0].x+0.01,pts[0].y); else for(let i=1;i<pts.length;i++)g.lineTo(pts[i].x,pts[i].y);};
      g.strokeStyle='rgba(0,0,0,.55)'; g.lineWidth=2*r+3.2; gp(); g.stroke();
      g.strokeStyle=outline; g.lineWidth=2*r+1.6; gp(); g.stroke();
      g.globalCompositeOperation='destination-out'; g.lineWidth=Math.max(0,2*r-1.2); gp(); g.stroke();
      g.globalCompositeOperation='source-over';
      ctx.setTransform(1,0,0,1,0,0);
      if(dashed)ctx.globalAlpha=0.8;
      ctx.drawImage(olCanvas,0,0);
    }
    ctx.restore();
  }

  function drawHealOverlay(){
    if(currentTab!=='heal'||!imgEl||peeking)return;
    const spots=curSpots(), coarse=COARSE;
    ctx.save();
    spots.forEach(sp=>{
      const sel=sp.id===activeSpotId, pend=spotPending(sp), wait=pend||!!(sp.ai&&sp.mode==='remove'&&fillState(queue[queueIdx],sp)==='busy');
      if(!showSpots&&!sel&&!wait)return;
      const rr=spotRadiusCss(sp);
      if(sel||pend){
        const pts=spotFramePts(sp);
        spotShape(sp,null,pend?(sp.rings?'rgba(255,255,255,.5)':'rgba(255,255,255,.28)'):null,sel?'rgba(255,255,255,.95)':null);
        if(sel&&sp.mode!=='remove'){
          const off=spotOffset(sp);
          if(off){
            const sp2=spotFramePts(sp,off);
            spotShape(sp,off,'rgba(122,170,106,.12)','rgba(154,204,138,.95)',true);
            // an arrow from the source to the spot
            const a=sp2[0], b=pts[0], d=Math.hypot(b.x-a.x,b.y-a.y);
            if(d>2*rr+8){
              const ux=(b.x-a.x)/d, uy=(b.y-a.y)/d;
              const s0={x:a.x+ux*(rr+3),y:a.y+uy*(rr+3)}, s1={x:b.x-ux*(rr+4),y:b.y-uy*(rr+4)};
              ctx.save(); ctx.lineWidth=1.4; ctx.strokeStyle='rgba(154,204,138,.95)';
              ctx.beginPath(); ctx.moveTo(s0.x,s0.y); ctx.lineTo(s1.x,s1.y); ctx.stroke();
              ctx.beginPath(); ctx.moveTo(s1.x,s1.y); ctx.lineTo(s1.x-ux*7-uy*4,s1.y-uy*7+ux*4);
              ctx.lineTo(s1.x-ux*7+uy*4,s1.y-uy*7-ux*4); ctx.closePath(); ctx.fillStyle='rgba(154,204,138,.95)'; ctx.fill();
              ctx.restore();
            }
          }
        }
      }
      // the pin
      const pn=pinOf(sp), R=(coarse?PIN_R+2:PIN_R);
      ctx.beginPath(); ctx.arc(pn.x,pn.y,R,0,Math.PI*2);
      ctx.fillStyle=sel?'#f4f1ea':'rgba(20,20,20,.7)'; ctx.fill();
      ctx.lineWidth=1.6; ctx.strokeStyle=sel?'#2c3a2c':'rgba(255,255,255,.92)'; ctx.stroke();
      ctx.beginPath(); ctx.arc(pn.x,pn.y,R*0.38,0,Math.PI*2);
      ctx.fillStyle=wait?'#e0cc7a':(sel?'#4a7a4a':({remove:'#e8e4da',heal:'#9acc8a',clone:'#7ab0d0'}[sp.mode]));
      ctx.fill();
    });
    // the stroke being painted
    if(healStroke){
      const pts=healStroke.pts.map(p=>origToFrame(p[0],p[1]));
      strokeShape(pts,healStroke.rOrig*viewZoom(),'rgba(255,255,255,.34)',null);
    }
    // things tapped, being outlined
    healTaps.forEach(t=>{if(t.item===queue[queueIdx]){drawWorking(ctx,origToFrame(t.u,t.v));scheduleOverlay();}});
    // the brush itself
    if(healCursor&&!healDrag){
      const R=brushRadiusCss(), outer=R*(1+0.9*healFeather/100);
      ctx.beginPath(); ctx.arc(healCursor.x,healCursor.y,R,0,Math.PI*2); strokeTwice(ctx);
      if(outer-R>2){ctx.setLineDash([3,3]);ctx.beginPath();ctx.arc(healCursor.x,healCursor.y,outer,0,Math.PI*2);strokeTwice(ctx);ctx.setLineDash([]);}
    }
    ctx.restore();
  }

  function hitSpotPin(f,isTouch){
    const lim=isTouch?24:11, spots=curSpots();
    let best=null, bd=Infinity;
    for(const sp of spots){
      if(!showSpots&&sp.id!==activeSpotId)continue;
      const p=pinOf(sp), d=Math.hypot(f.x-p.x,f.y-p.y);
      if(d<lim&&d<bd){bd=d;best=sp;}
    }
    return best;
  }

  function healPointerDown(e,isTouch){
    if(!imgEl)return false;
    const f=framePt(e);
    const sel=curSpot();
    // grab the selected spot's source
    if(sel&&sel.mode!=='remove'){
      const off=spotOffset(sel);
      if(off){
        if(onSpot(f,sel,off,isTouch?22:9)){
          pushHistory();
          healDrag={spot:sel,f0:f,off0:off.slice()};
          return true;
        }
      }
    }
    const hit=hitSpotPin(f,isTouch);
    if(hit){activeSpotId=hit.id;syncHealUI();scheduleOverlay();return 'consumed';}
    if(healByTap()){
      if(activeSpotId){activeSpotId=null;syncHealUI();}
      tapOnPhoto(e,isTouch,healTapObject);
      return 'consumed';
    }
    const o=frameToOrig(f.x,f.y);
    if(o.u<0||o.u>1||o.v<0||o.v>1)return 'consumed';
    const {W,H}=photoWH();
    healStroke={pts:[[o.u,o.v]],rOrig:brushRadiusCss()/viewZoom()};
    healCursor=f;
    if(activeSpotId){activeSpotId=null;syncHealUI();}
    return true;
  }
  function healPointerMove(e){
    const f=framePt(e);
    healCursor=f;
    if(healDrag){
      const a=frameToOrig(healDrag.f0.x,healDrag.f0.y), b=frameToOrig(f.x,f.y), {W,H}=photoWH();
      const sp=healDrag.spot;
      sp.src=[(healDrag.off0[0]+(b.u-a.u)*W)/W,(healDrag.off0[1]+(b.v-a.v)*H)/H];
      sp.v=(sp.v||1)+1;
      scheduleDraw();
      return true;
    }
    if(healStroke){
      const o=frameToOrig(f.x,f.y), last=healStroke.pts[healStroke.pts.length-1], {W,H}=photoWH();
      const d=Math.hypot((o.u-last[0])*W,(o.v-last[1])*H);
      if(d>=healStroke.rOrig*0.3)healStroke.pts.push([Math.max(0,Math.min(1,o.u)),Math.max(0,Math.min(1,o.v))]);
      scheduleOverlay();
      return true;
    }
    return false;
  }
  function healPointerUp(cancel){
    if(healDrag){healDrag=null;syncHealUI();scheduleDraw();return;}
    if(!healStroke)return;
    const st=healStroke; healStroke=null;
    if(cancel){scheduleOverlay();return;}
    const {W,H}=photoWH();
    pushHistory();
    const sp={id:'h'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),v:1,mode:healMode,
      pts:st.pts,size:st.rOrig/Math.min(W,H),feather:healFeather,opacity:healOpacity,src:null,seed:0};
    curSpots().push(sp);
    fillByItself(sp);
    activeSpotId=sp.id;
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncHealUI(); scheduleDraw();
  }
  function healHover(e){
    if(!canvasEl)return;
    const r=canvasEl.getBoundingClientRect();
    const inside=e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom;
    const f=inside?framePt(e):null;
    let cursor='crosshair';
    if(f){
      const sel=curSpot();
      if(sel&&sel.mode!=='remove'){
        const off=spotOffset(sel);
        if(off&&onSpot(f,sel,off,9))cursor='move';
      }
      if(cursor==='crosshair'&&hitSpotPin(f,false))cursor='pointer';
    }
    canvasEl.style.cursor=spaceHeld?'grab':cursor;
    const show=f&&cursor==='crosshair'&&!spaceHeld&&!healByTap();
    if(show||healCursor){healCursor=show?f:null;scheduleOverlay();}
  }

  // Remove by tapping: outline what is under the tap, then remove it like
  // anything painted. Nothing is added, or there to undo, until the outline is in
  function healTapObject(f){
    const item=queue[queueIdx], o=frameToOrig(f.x,f.y);
    if(!item||!(o.u>=0&&o.u<=1&&o.v>=0&&o.v<=1))return;
    const key=objKey(o.u,o.v), had=item._sel&&item._sel.get(key);
    if(had&&had.state==='failed')item._sel.delete(key);
    const e=(item._sel&&item._sel.get(key))||selAsk(item,key,{type:'object',u:o.u,v:o.v}), t={item,u:o.u,v:o.v,e};
    healTaps.push(t);
    haptic(8); fillWarm();
    t.p=Promise.resolve(e.p).then(()=>{
      healTaps=healTaps.filter(x=>x!==t);
      if(queue[queueIdx]!==item){return;}
      if(e.state!=='ready'){
        syncHealUI(); scheduleOverlay();
        flash(e.state==='failed'?'That didn\u2019t work \u2014 tap it again':'Couldn\u2019t outline that \u2014 try painting over it',2400);
        return;
      }
      // the likeliest reading of the tap, unless it's most of the photo
      const fits=[e.first,...e.maps.map((_,i)=>i).reverse()].find(i=>e.maps[i].area<=0.4);
      const rings=fits==null?[]:selRings(e.maps[fits].m,e.mw,e.mh,0.007);
      if(!rings.length){syncHealUI();scheduleOverlay();flash('That\u2019s too big to remove \u2014 paint over part of it',2400);return;}
      let x0=1e4, y0=1e4, x1=0, y1=0;
      rings.forEach(r=>{for(let i=0;i<r.length;i+=2){x0=Math.min(x0,r[i]);x1=Math.max(x1,r[i]);y0=Math.min(y0,r[i+1]);y1=Math.max(y1,r[i+1]);}});
      const {W,H}=photoWH();
      pushHistory();
      const sp={id:'h'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),v:1,mode:'remove',
        pts:[[o.u,o.v]],rings,size:Math.max((x1-x0)*W,(y1-y0)*H)/20000/Math.min(W,H),feather:healFeather,opacity:healOpacity,src:null,seed:0};
      curSpots().push(sp);
      fillByItself(sp);
      activeSpotId=sp.id;
      item.edits=edits;
      syncHealUI(); scheduleDraw();
    });
    syncHealUI(); scheduleOverlay();
  }
  // Everything being removed from a photo, done: taps outlined, fills made, and
  // any fill redone that a later one overlapped
  async function healDone(item){
    while(healTaps.some(t=>t.item===item))await Promise.all(healTaps.filter(t=>t.item===item).map(t=>t.p));
    for(let k=0;item&&k<200;k++){
      const spots=(queue[queueIdx]===item?edits:item.edits||{}).heal||[];
      const reading=spots.map((s,i)=>spotResult(item,spots,i)).some((R,i)=>!R&&spots[i].ai), ai=fillsOf(item);
      if(ai.length)await Promise.all(ai.map(j=>j.p));
      else if(item._healCache&&[...item._healCache.values()].some(e=>!e.ready))await healSettled(item);
      else if(reading)await new Promise(r=>setTimeout(r,40));
      else break;
    }
  }
  // Large things are filled by the AI without asking, once it is on this device
  function fillByItself(sp){
    const item=queue[queueIdx], spots=curSpots();
    if(item&&sp.mode==='remove'&&fills.here&&!fills.shy&&fillFits(item,spots,spots.indexOf(sp)))sp.ai=1;
  }
  // How a spot with ai set is doing: done, busy, or '' where it can't be had
  function fillState(item,sp){
    const {W,H}=photoWH(), k=fillPlan(sp,W,H).key, px=item._fillPix&&item._fillPix.get(k);
    return px?(px.none?'':'done'):fills.jobs.has(k)?'busy':fillHas(sp,W,H)?'done':'';
  }
  // The AI's fill for the chosen spot, or back to the quick one
  window.feHealAi=function(){
    const item=queue[queueIdx], sp=curSpot();
    if(!item||!sp||sp.mode!=='remove')return;
    const how=sp.ai?fillState(item,sp):'';
    if(how==='busy'){
      pushHistory();
      const {W,H}=photoWH(), key=fillPlan(sp,W,H).key;
      fillSkip(item,key); fillBack(sp);
      fillFree(fills.jobs.get(key));
      // nothing else waits for it: no more of it is downloaded either
      if(!fills.here&&![...fills.jobs.values()].some(j=>j.now())){
        fills.asked=false;
        if(ai.cut.fill)ai.cut.fill.abort();
      }
    }else if(how){
      pushHistory();
      delete sp.ai; delete sp.pic;
    }else{
      if(!sp.ai){pushHistory();sp.ai=1;}
      fills.asked=true; item._fillBad=null;
      haptic(8);
    }
    item.edits=edits;
    syncHealUI(); scheduleDraw();
  };
  window.feHealTool=function(t){
    healTool=t;
    healCursor=null;
    if(activeSpotId)activeSpotId=null;
    syncHealUI(); scheduleOverlay();
  };
  window.feHealMode=function(m){
    healMode=m;
    const sp=curSpot();
    if(sp&&sp.mode!==m){
      pushHistory();
      sp.mode=m; sp.v=(sp.v||1)+1;
      if(m==='remove')sp.src=null;
      if(queue[queueIdx])queue[queueIdx].edits=edits;
      scheduleDraw();
    }
    syncHealUI();
  };
  let healGesture=null;
  window.feHealProp=function(k,val){
    const n=parseInt(val,10)||0;
    if(k==='size')healSize=Math.max(1,n);
    if(k==='feather')healFeather=n;
    if(k==='opacity')healOpacity=n;
    syncSlider('hl-'+k,n,k==='size'?1:0,100,n);
    const sp=curSpot();
    // feather and opacity act on the chosen spot; size sets the brush
    if(sp&&k!=='size'){
      if(!healGesture)healGesture=snapshot();
      if(k==='opacity'){sp.opacity=n;scheduleDraw();}
      else{sp._pendingFeather=n;}
    }
    if(k==='size'&&healCursor)scheduleOverlay();
  };
  window.feHealPropCommit=function(k){
    const sp=curSpot();
    if(sp&&k==='feather'&&sp._pendingFeather!=null){sp.feather=sp._pendingFeather;delete sp._pendingFeather;sp.v=(sp.v||1)+1;scheduleDraw();}
    if(healGesture){undoStack.push(healGesture);if(undoStack.length>40)undoStack.shift();redoStack.length=0;healGesture=null;syncHistoryUI();}
    if(queue[queueIdx])queue[queueIdx].edits=edits;
  };
  window.feHealAnother=function(){
    const sp=curSpot(); if(!sp)return;
    pushHistory();
    if(sp.ai&&sp.mode==='remove'){
      sp.ai=sp.ai%4+1;                 // the next of the model's answers
      fills.asked=true;
      if(queue[queueIdx])queue[queueIdx]._fillBad=null;
    }else{sp.seed=(sp.seed||0)+1; sp.src=null; sp.v=(sp.v||1)+1;}
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncHealUI(); scheduleDraw();
    flash(sp.mode!=='remove'?'Trying another source':sp.ai&&!fills.here?'Downloading the AI fill first \u2014 about 40 MB':'Trying another fill');
  };
  window.feHealDelete=function(){
    const spots=curSpots(), i=spots.findIndex(s=>s.id===activeSpotId);
    if(i<0)return;
    pushHistory();
    spots.splice(i,1); activeSpotId=null;
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncHealUI(); scheduleDraw();
  };
  window.feHealToggleSpots=function(){showSpots=!showSpots;syncHealUI();scheduleOverlay();};
  window.feHealClear=function(){
    if(!curSpots().length)return;
    pushHistory();
    edits.heal=[]; activeSpotId=null;
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncHealUI(); scheduleDraw();
    flash('All spots cleared');
  };
  function syncHealUI(){
    const pane=document.getElementById('fe-pane-heal');
    if(!pane)return;
    const spots=edits&&edits.heal||[], sp=spots.find(s=>s.id===activeSpotId)||null;
    if(!sp)activeSpotId=null;
    const mode=sp?sp.mode:healMode;
    pane.querySelectorAll('.heal-mode').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode));
    const setS=(k,v,min)=>{const el=document.getElementById('slider-hl-'+k);if(el)el.value=v;syncSlider('hl-'+k,v,min,100,v);};
    // painting or tapping, for Remove; a brush has a size, a tap doesn't
    const sw=document.getElementById('heal-tool');
    if(sw){
      sw.hidden=mode!=='remove';
      sw.querySelectorAll('button').forEach(b=>{const on=b.dataset.tool===healTool;b.classList.toggle('active',on);b.setAttribute('aria-pressed',on?'true':'false');});
    }
    const byTap=mode==='remove'&&healTool==='object', szRow=document.getElementById('row-hl-size');
    if(szRow)szRow.hidden=byTap;
    // the AI's fill, offered where PatchMatch's is likely to show
    const item=queue[queueIdx], ab=document.getElementById('heal-ai'), note=document.getElementById('heal-ai-note');
    const can=!!(item&&sp&&sp.mode==='remove'&&fillFits(item,spots,spots.indexOf(sp))), how=can&&sp.ai?fillState(item,sp):'';
    fillLook();
    if(ab){ab.hidden=!can;ab.classList.toggle('on',!how);ab.textContent=how==='done'?'Quick fill':how==='busy'?'Stop':'Fill with AI';}
    // the first time: what it does and how big it is, then how far it has come
    const first=can&&!fills.here&&how!=='done';
    if(note){
      note.hidden=!first;
      if(first)note.textContent=how?(fills.text||'Getting the AI ready\u2026').replace(/([^\u2026])$/,'$1.')+' You can go on editing meanwhile.'
        :'Large things can leave a smudge. Fill with AI carries on the grass, leaves or water around them. The first time, it downloads about 40 MB and keeps it on this device; your photo is never uploaded.';
    }
    const hh=document.getElementById('heal-hint'), th=document.getElementById('heal-tap-hint');
    if(hh)hh.hidden=byTap;
    if(th){
      th.hidden=!byTap;
      th.textContent=(COARSE?'Tap':'Click')+' a thing to remove it. For shadows and leftovers, switch to Brush and paint over them.'+
        (aiHere||ai.sess.samDec?'':' The first time, this downloads about 20 MB of AI and keeps it on this device; your photo is never uploaded.');
      if(byTap)syncAiNote();
    }
    setS('size',healSize,1);
    setS('feather',sp?sp.feather:healFeather,0);
    setS('opacity',sp?(sp.opacity==null?100:sp.opacity):healOpacity,0);
    const an=document.getElementById('heal-another');
    if(an){an.disabled=!sp;an.textContent=sp&&sp.mode==='remove'?'Try again':'Another source';}
    const del=document.getElementById('heal-delete'); if(del)del.disabled=!sp;
    const clr=document.getElementById('heal-clear'); if(clr)clr.disabled=!spots.length;
    const sh=document.getElementById('heal-show'); if(sh)sh.classList.toggle('on',showSpots);
    const pend=item&&spots.some(s=>spotPending(s)), filling=item&&fillsOf(item).length>0;
    const st=document.getElementById('heal-status');
    const tapped=healTaps.find(t=>t.item===item&&t.e.state==='busy');
    if(st)st.textContent=tapped?tapped.e.text:pend?'Removing\u2026':filling?(first&&how?'Getting ready\u2026':fills.text||'Filling in\u2026'):(spots.length?spots.length+' spot'+(spots.length===1?'':'s'):'');
    pane.classList.toggle('busy',!!(pend||tapped||filling));
    const tab=document.getElementById('fe-tab-heal');
    if(tab)tab.classList.toggle('edited',spots.length>0);
  }
  // A Remove finishing in the background: show it. Worked through first, as the
  // status asks each spot whether it is done, and a spot over this one isn't now
  onHealReady=()=>{
    const item=queue[queueIdx], spots=edits&&edits.heal||[];
    if(item&&item.img)spots.forEach((s,i)=>spotResult(item,spots,i));
    syncHealUI(); scheduleDraw();
  };

  // ── Geometry tools ──
  window.feAutoLevel=function(){
    if(!imgEl||!queue[queueIdx])return;
    const src=developedSource(queue[queueIdx],edits,orientNow(),Math.min(1,700/Math.max(imgEl.naturalWidth,imgEl.naturalHeight)));
    const res=autoLevelAngle(src);
    if(!res){flash('No clear horizon or upright lines to level by');return;}
    // a mirrored photo leans the other way
    let a=Math.round(res.angle*flipH*flipV*10)/10;
    a=Math.max(-45,Math.min(45,a));
    if(Math.abs(a-straighten)<0.05){flash('Already level');return;}
    pushHistory();
    const el=document.getElementById('slider-straighten'); if(el)el.value=a;
    window.feStraighten(a);
    flash('Levelled ('+(a>0?'+':'')+a.toFixed(1)+'\u00b0)');
  };
  window.feResetGeometry=function(){
    if(!geoActive(edits))return;
    pushHistory();
    ADJUSTMENTS.forEach(a=>{if(a.group==='geometry')edits[a.key]=0;});
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncEditUI(); scheduleDraw();
  };

  // ── Before / after split ──
  let splitView=false, splitX=0.5, splitDrag=false, beforeCache=null;
  window.feToggleSplit=function(){
    splitView=!splitView;
    const b=document.getElementById('fe-split-btn');
    if(b){b.classList.toggle('peeking',splitView);b.setAttribute('aria-pressed',String(splitView));}
    if(!splitView)beforeCache=null;
    else flash('Drag the line to compare');
    draw();
  };
  // the left side shows the photo as it came in, framed the same way
  function drawSplit(){
    const cw=canvasEl.width, ch=canvasEl.height;
    const key=[cw,ch,dispW,dispH,cx,cy,scale,view.z,view.x,view.y,totalRot(),flipH,flipV,imgEl&&imgEl.src].join('|');
    if(!beforeCache||beforeCache.key!==key){
      const c=newCanvas(cw,ch), g=c.getContext('2d',RF);
      g.scale(cw/dispW,ch/dispH);
      renderPhoto(g,dispW,dispH,placement(1),effective(blankEdits()),null,null);
      beforeCache={key,c};
    }
    const x=Math.round(splitX*dispW);
    ctx.save();
    ctx.beginPath(); ctx.rect(0,0,x,dispH); ctx.clip();
    ctx.setTransform(1,0,0,1,0,0);
    ctx.drawImage(beforeCache.c,0,0);
    ctx.restore();
  }
  function drawSplitHandle(){
    const x=Math.round(splitX*dispW)+0.5, y=dispH/2;
    ctx.save();
    ctx.fillStyle='rgba(0,0,0,.35)'; ctx.fillRect(x-1.5,0,3,dispH);
    ctx.fillStyle='#f4f1ea'; ctx.fillRect(x-0.5,0,1,dispH);
    ctx.beginPath(); ctx.arc(x,y,COARSE?16:13,0,Math.PI*2);
    ctx.fillStyle='rgba(20,20,20,.75)'; ctx.fill(); ctx.lineWidth=1.5; ctx.strokeStyle='#f4f1ea'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x-4,y-4.5); ctx.lineTo(x-8,y); ctx.lineTo(x-4,y+4.5);
    ctx.moveTo(x+4,y-4.5); ctx.lineTo(x+8,y); ctx.lineTo(x+4,y+4.5); ctx.stroke();
    ctx.restore();
    if(x>70)drawTag('BEFORE',8,'left');
    if(dispW-x>70)drawTag('AFTER',dispW-8,'right');
  }
  // a small caption in the photo's top corner
  function drawTag(t,tx,align){
    ctx.save();
    ctx.font='600 10px '+(getComputedStyle(document.body).getPropertyValue('--fb')||'sans-serif');
    ctx.textBaseline='top'; ctx.textAlign=align;
    const w=ctx.measureText(t).width+12, bx=align==='left'?tx:tx-w;
    ctx.fillStyle='rgba(20,20,20,.62)'; ctx.fillRect(bx,8,w,18);
    ctx.fillStyle='#f4f1ea'; ctx.fillText(t,align==='left'?bx+6:tx-6,12);
    ctx.restore();
  }
  function splitHit(f,isTouch){return splitView&&!peeking&&Math.abs(f.x-splitX*dispW)<=(isTouch?26:10);}

  // ══ AI: DEPTH AND SUBJECT, ON THE DEVICE ═════
  // Small models run in the browser with ONNX Runtime (WebAssembly):
  //   Depth Anything V2 Small (Apache-2.0) — how near each pixel is
  //   MODNet (Apache-2.0)                  — people, down to their hair
  //   SlimSAM (Apache-2.0)                 — the outline of anything you tap
  //   LaMa (Apache-2.0)                    — what to put where something was
  // They download the first time they're needed and are then kept in the
  // browser's cache. They run in a background worker, so the editor stays
  // responsive while they work. The photo never leaves the device.
  const AI_ORT_BASE='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
  const AI_HF='https://huggingface.co/';
  const AI_MODELS={
    subject:{url:AI_HF+'Xenova/modnet/resolve/main/onnx/model_quantized.onnx',mb:6.3},
    depth:{url:AI_HF+'onnx-community/depth-anything-v2-small/resolve/main/onnx/model_quantized.onnx',mb:26},
    samEnc:{url:AI_HF+'Xenova/slimsam-77-uniform/resolve/main/onnx/vision_encoder_quantized.onnx',mb:8.5},
    samDec:{url:AI_HF+'Xenova/slimsam-77-uniform/resolve/main/onnx/prompt_encoder_mask_decoder_quantized.onnx',mb:4.7},
    // one person's page, so this exact version of it
    fill:{url:AI_HF+'othytenk/lama-int4-int8/resolve/b52ebb642126086fe3da1524a3b1d7629ae4c6a9/lama_int4_int8_r4.onnx',mb:35.2,room:'fill'},
  };
  const AI_CACHE='ttl-ai-models-v1';
  // A room is an engine and the models it holds. The fill has one of its own:
  // it works for seconds at a time, and things tapped meanwhile shouldn't wait
  // for it; it can use the graphics chip, which needs another build of the
  // engine; and it is closed, memory and all, once nothing needs filling.
  const aiRoom=own=>({own,worker:null,wait:new Map(),engineP:null,ort:null,local:{},pq:null,gpu:false});
  const ai={main:aiRoom(false),fill:aiRoom(true),sess:{},loadP:{},cut:{},subs:new Set(),seq:0,stage:'',tries:0};
  const roomOf=k=>ai[AI_MODELS[k].room||'main'];
  function aiRoomClose(r,err){
    if(r.worker){try{r.worker.terminate();}catch(e){}}
    r.worker=null; r.engineP=null; r.gpu=false;
    for(const k in AI_MODELS)if(roomOf(k)===r){delete ai.sess[k];delete ai.loadP[k];}
    const left=[...r.wait.values()]; r.wait.clear();
    left.forEach(p=>p.rej(err||new Error('The AI was closed')));
  }

  async function aiFetch(url,onBytes,signal){
    let cache=null;
    try{
      if(typeof caches!=='undefined'){
        cache=await caches.open(AI_CACHE);
        const hit=await cache.match(url);
        if(hit){const b=await hit.arrayBuffer();onBytes(b.byteLength,b.byteLength,true);return b;}
      }
    }catch(e){cache=null;}
    // Where the line drops, the download carries on from there: on a phone the
    // larger models take minutes, and used to start over from nothing
    let buf=null, parts=[], got=0, total=0, mark=0;
    for(let drops=0;!buf;){
      try{
        const res=await fetch(url,Object.assign({mode:'cors',signal},got?{headers:{Range:'bytes='+got+'-'}}:{}));
        if(!res.ok){const e=new Error('download failed ('+res.status+')');e.final=true;throw e;}
        if(got&&res.status!==206){parts=[];got=0;}       // it can only send the whole again
        if(!got)total=+(res.headers.get('content-length')||0);
        if(res.body&&res.body.getReader){
          const rd=res.body.getReader();
          for(;;){
            const {done,value}=await rd.read();
            if(done)break;
            parts.push(value); got+=value.length; onBytes(got,total,false);
          }
          // encoded on the way, the count can't be compared
          if(total&&got<total&&!res.headers.get('content-encoding'))throw new Error('download cut short');
          const all=new Uint8Array(got); let o=0;
          for(const p of parts){all.set(p,o);o+=p.length;}
          buf=all.buffer;
        }else{buf=await res.arrayBuffer();onBytes(buf.byteLength,buf.byteLength,false);}
      }catch(e){
        if(got-mark>1048576){mark=got;drops=0;}
        if(e.final||!got||(signal&&signal.aborted)||++drops>6)throw e;
        await new Promise(r=>setTimeout(r,800*drops));
      }
    }
    try{if(cache)await cache.put(url,new Response(buf.slice(0),{headers:{'content-type':'application/octet-stream'}}));}catch(e){}
    return buf;
  }

  // The worker holds ONNX Runtime and the loaded models, and does one job
  // at a time. Tensors cross as {type, data, dims}. Asked for the graphics
  // chip, it uses the build for that if there is one to be had; that build is
  // 5 MB, so it is sent for right away, to arrive alongside the model.
  const AI_WORKER_SRC=`let ort=null,ep='wasm',chain=Promise.resolve();const S={};
async function handle(m){try{
 if(m.op==='init'){
  if(m.gpu){try{if(await navigator.gpu.requestAdapter())ep='webgpu';}catch(_){}}
  if(ep==='webgpu')fetch(m.base+'ort-wasm-simd-threaded.asyncify.wasm',{credentials:'same-origin'}).catch(()=>{});
  ort=await import(m.base+(ep==='webgpu'?'ort.webgpu.min.mjs':'ort.wasm.min.mjs'));ort.env.wasm.wasmPaths=m.base;ort.env.wasm.numThreads=1;self.postMessage({id:m.id,ok:true,gpu:ep==='webgpu'});}
 else if(m.op==='load'){const s=await ort.InferenceSession.create(new Uint8Array(m.buf),{executionProviders:[ep],graphOptimizationLevel:'all'});S[m.key]=s;self.postMessage({id:m.id,ok:true,inputs:s.inputNames,outputs:s.outputNames});}
 else if(m.op==='run'){const f={};for(const k in m.feeds){const t=m.feeds[k];f[k]=new ort.Tensor(t.type,t.data,t.dims);}
  const r=await S[m.key].run(f),out={},tr=[];
  for(const k in r){const d=r[k].data.slice();out[k]={data:d,dims:r[k].dims};tr.push(d.buffer);}
  self.postMessage({id:m.id,ok:true,out},tr);}
}catch(err){self.postMessage({id:m.id,ok:false,err:String(err&&err.message||err)});}}
self.onmessage=e=>{chain=chain.then(()=>handle(e.data));};`;
  function aiCall(r,msg,transfer){
    return new Promise((res,rej)=>{
      const id=++ai.seq;
      r.wait.set(id,{res,rej});
      try{r.worker.postMessage(Object.assign({id},msg),transfer||[]);}
      catch(e){r.wait.delete(id);rej(e);}
    });
  }
  function aiWorkerStart(r){
    return new Promise((res,rej)=>{
      let w;
      try{w=new Worker(URL.createObjectURL(new Blob([AI_WORKER_SRC],{type:'text/javascript'})),{type:'module'});}
      catch(e){rej(e);return;}
      r.worker=w;
      w.onmessage=e=>{
        const m=e.data, p=r.wait.get(m.id);
        if(!p)return;
        r.wait.delete(m.id);
        if(m.ok)p.res(m); else p.rej(new Error(m.err));
      };
      // a worker that can't start, or stops: what it held is gone
      w.onerror=e=>{
        if(e&&e.preventDefault)e.preventDefault();
        const err=new Error((e&&e.message)||'The AI worker stopped');
        if(r.worker===w)aiRoomClose(r,err); else try{w.terminate();}catch(_){}
        rej(err);
      };
      const timer=setTimeout(()=>rej(new Error('The AI worker didn\u2019t start')),30000);
      aiCall(r,{op:'init',base:AI_ORT_BASE,gpu:r.own&&!r.noGpu}).then(m=>{clearTimeout(timer);r.gpu=!!m.gpu;res();},e=>{clearTimeout(timer);rej(e);});
    });
  }
  // The engine: the worker, or the page itself where a browser can't run one.
  // Not for the fill, which would freeze the page while it works
  function aiEngine(r){
    if(r.engineP)return r.engineP;
    const p=r.engineP=(async()=>{
      if(typeof Worker!=='undefined'){
        try{await aiWorkerStart(r);return;}
        catch(e){
          if(r.worker){try{r.worker.terminate();}catch(_){}r.worker=null;}
          r.wait.forEach(p=>p.rej(e)); r.wait.clear();
          if(r.own)throw e;
          console.warn('AI worker unavailable, running on the page:',e);
        }
      }
      if(r.own)throw Object.assign(new Error('No workers here'),{stage:'prepare'});
      // a failed import is remembered by the browser, so a retry asks again
      const ort=r.ort||await import(AI_ORT_BASE+'ort.wasm.min.mjs'+(ai.tries++?'?retry='+ai.tries:''));
      ort.env.wasm.wasmPaths=AI_ORT_BASE;
      ort.env.wasm.numThreads=1;      // a plain static site can't use threads
      r.ort=ort;
    })();
    p.catch(()=>{if(r.engineP===p)r.engineP=null;});
    return p;
  }
  async function aiSession(k,buf){
    const r=roomOf(k);
    if(r.worker){
      const m=await aiCall(r,{op:'load',key:k,buf},[buf]);
      return {inputs:m.inputs,outputs:m.outputs};
    }
    if(!r.ort)throw new Error('The AI engine stopped');
    const s=await r.ort.InferenceSession.create(buf,{executionProviders:['wasm'],graphOptimizationLevel:'all'});
    r.local[k]=s;
    return {inputs:s.inputNames,outputs:s.outputNames};
  }
  // Run a model. feeds: {name: {type, data, dims}}; so is what comes back.
  // transfer: buffers the worker may take over (the caller is done with them)
  function aiRun(k,feeds,transfer){
    const room=roomOf(k);
    if(room.worker)return aiCall(room,{op:'run',key:k,feeds},transfer).then(r=>r.out);
    const job=(room.pq||Promise.resolve()).then(async()=>{
      const ort=room.ort, s=room.local[k];
      if(!ort||!s)throw new Error('The AI engine stopped');
      const f={};
      for(const n in feeds){const t=feeds[n];f[n]=new ort.Tensor(t.type,t.data,t.dims);}
      const r=await s.run(f), out={};
      for(const n in r)out[n]={data:r[n].data,dims:r[n].dims};
      return out;
    });
    room.pq=job.catch(()=>{});
    return job;
  }

  // Get the given models ready: the engine first, then each model,
  // downloaded unless this device has it already. Errors carry the stage
  // they happened in: engine, download or prepare.
  function aiLoad(onProgress,keys,what){
    const own=onProgress||(()=>{}), label=what||'AI models';
    keys=keys||['subject','depth'];
    // a download two things wait for reports to both
    const prog=p=>ai.subs.forEach(f=>f(p));
    ai.subs.add(own);
    return (async()=>{
      own({text:'Loading the AI engine\u2026',frac:0.02});
      ai.stage='engine';
      try{for(const r of new Set(keys.map(roomOf)))await aiEngine(r);}catch(e){e.stage=e.stage||'engine';throw e;}
      const need=keys.filter(k=>!ai.sess[k]);
      const total=need.reduce((t,k)=>t+AI_MODELS[k].mb,0)||1;
      let before=0;
      for(const k of need){
        const m=AI_MODELS[k];
        if(!ai.loadP[k]){
          const at=before;
          const lp=(async()=>{
            ai.stage='download';
            let buf;
            try{
              const cut=ai.cut[k]=typeof AbortController!=='undefined'?new AbortController():null;
              buf=await aiFetch(m.url,(got,tot,cached)=>{
                const mb=at+got/1048576;
                prog({text:cached?'Loading saved '+label+'\u2026':'Downloading '+label+' \u2014 '+Math.min(total,mb).toFixed(0)+' of '+total.toFixed(0)+' MB',
                      frac:Math.min(0.9,0.05+0.85*mb/total)});
              },cut?cut.signal:undefined);
            }catch(e){e.stage='download';throw e;}
            prog({text:'Getting the AI ready\u2026',frac:Math.min(0.95,0.05+0.85*(at+m.mb)/total)});
            ai.stage='prepare';
            try{ai.sess[k]=await aiSession(k,buf);}catch(e){e.stage='prepare';throw e;}
          })();
          ai.loadP[k]=lp;
          lp.catch(()=>{if(ai.loadP[k]===lp)delete ai.loadP[k];});
        }
        await ai.loadP[k];
        before+=m.mb;
      }
      ai.stage='analyse';
      return ai;
    })().finally(()=>{ai.subs.delete(own);});
  }
  // What to tell someone when it didn't work
  function aiErrText(err){
    const stage=(err&&err.stage)||ai.stage;
    return stage==='engine'?'Couldn\u2019t load the AI engine. Check your connection and try again.'
      :stage==='download'?'Couldn\u2019t download the AI models. Check your connection and try again.'
      :stage==='prepare'?'This browser couldn\u2019t run the AI. An up-to-date Chrome, Edge, Firefox or Safari can.'
      :'Couldn\u2019t analyse this photo. Try again.';
  }

  function aiDims(W,H,target,mult,byShort,maxLong){
    let s=byShort?target/Math.min(W,H):target/Math.max(W,H);
    if(maxLong&&Math.max(W,H)*s>maxLong)s=maxLong/Math.max(W,H);
    return [Math.max(mult,Math.round(W*s/mult)*mult),Math.max(mult,Math.round(H*s/mult)*mult)];
  }
  function aiTensor(img,w,h,mean,std){
    const c=newCanvas(w,h), g=c.getContext('2d',RF);
    g.imageSmoothingQuality='high';
    g.drawImage(img,0,0,w,h);
    const d=g.getImageData(0,0,w,h).data, n=w*h, t=new Float32Array(3*n);
    for(let p=0,i=0;p<n;p++,i+=4){
      t[p]=(d[i]/255-mean[0])/std[0];
      t[n+p]=(d[i+1]/255-mean[1])/std[1];
      t[2*n+p]=(d[i+2]/255-mean[2])/std[2];
    }
    return t;
  }
  // a model's first output as an image-shaped map
  function aiOut(res,meta){
    const t=res[meta.outputs[0]], dm=t.dims;
    return {data:t.data,w:dm[dm.length-1],h:dm[dm.length-2]};
  }
  // an image-shaped model input, run, first output back
  async function aiRunImage(k,img,w,h,mean,std){
    const meta=ai.sess[k], t=aiTensor(img,w,h,mean,std);
    return aiOut(await aiRun(k,{[meta.inputs[0]]:{type:'float32',data:t,dims:[1,3,h,w]}},[t.buffer]),meta);
  }
  const nextPaint=()=>new Promise(r=>requestAnimationFrame(()=>setTimeout(r,30)));

  // A float map onto a w x h grayscale canvas, then scaled to the maps' size
  function mapToBytes(src,sw,sh,mw,mh,norm){
    const c=newCanvas(sw,sh), g=c.getContext('2d',RF), id=g.createImageData(sw,sh);
    for(let p=0;p<sw*sh;p++){const v=norm(src[p]);id.data[p*4]=id.data[p*4+1]=id.data[p*4+2]=v;id.data[p*4+3]=255;}
    g.putImageData(id,0,0);
    const o=newCanvas(mw,mh), og=o.getContext('2d',RF);
    og.imageSmoothingQuality='high';
    og.drawImage(c,0,0,mw,mh);
    return og.getImageData(0,0,mw,mh).data;
  }

  // Does a matte outline something standing in front of what is behind it?
  // A real outline does: along most of its edge the depth drops as you step
  // out of it. The patches MODNet marks on photos that aren't of people
  // (a petal, part of a sweater, a calf's cheek) mostly end inside one
  // surface, where the depth runs on unchanged, and the face beside them
  // goes unmarked; trusting them blurs the face and cuts the petal out.
  function matteFitsDepth(mat,dep,mw,mh){
    const n=mw*mh, B=new Float32Array(n), NB=new Float32Array(n), BD=new Float32Array(n), NBD=new Float32Array(n);
    for(let p=0;p<n;p++){const b=mat[p]>0.5?1:0;B[p]=b;NB[p]=1-b;BD[p]=b*dep[p];NBD[p]=(1-b)*dep[p];}
    const r=Math.max(3,Math.round(Math.max(mw,mh)*0.02)), tmp=new Float32Array(n);
    const sB=new Float32Array(n), sNB=new Float32Array(n), sBD=new Float32Array(n), sNBD=new Float32Array(n);
    boxBlurLuma(B,tmp,sB,mw,mh,r); boxBlurLuma(NB,tmp,sNB,mw,mh,r);
    boxBlurLuma(BD,tmp,sBD,mw,mh,r); boxBlurLuma(NBD,tmp,sNBD,mw,mh,r);
    let edge=0, fits=0;
    for(let y=1;y<mh-1;y++)for(let x=1;x<mw-1;x++){
      const p=y*mw+x;
      // the matte's own outline: a marked pixel with an unmarked neighbour
      if(!B[p]||(B[p-1]&&B[p+1]&&B[p-mw]&&B[p+mw]))continue;
      if(sB[p]<0.05||sNB[p]<0.05)continue;
      edge++;
      // nearer inside than outside, on either side of this stretch of edge
      if(sBD[p]/sB[p]-sNBD[p]/sNB[p]>0.04)fits++;
    }
    return edge>0&&fits>=edge*0.6;
  }

  // The layer of the scene that some pixels at depth z0 belong to:
  // everything joined to them without a jump in depth, the way a child,
  // her arm and the calf whose cheek she holds are joined, and parted from
  // the wall behind by an edge. Focus holds the depths of all of it, not
  // just of one point, so a face a little further back than the hand stays
  // sharp. It reaches no further than REACH from z0, and where it ends
  // there rather than at an edge, as the ground does, running on smoothly
  // away from the camera, it is no layer but a surface: null, and focus
  // goes by distance alone, so the ground still softens with distance.
  function depthLayer(dep,mw,mh,seeds,z0){
    const n=mw*mh, inR=new Uint8Array(n), q=new Int32Array(n), TOL=0.012, REACH=0.2;
    let qt=0, edge=0, cut=0;
    for(const s of seeds)if(!inR[s]){inR[s]=1;q[qt++]=s;}
    if(!qt)return null;
    for(let qh=0;qh<qt;qh++){
      const p=q[qh], z=dep[p], x=p%mw;
      for(let k=0;k<4;k++){
        let o;
        if(k===0){if(x===0)continue;o=p-1;}
        else if(k===1){if(x===mw-1)continue;o=p+1;}
        else if(k===2){if(p<mw)continue;o=p-mw;}
        else{if(p>=n-mw)continue;o=p+mw;}
        if(inR[o])continue;
        const zo=dep[o];
        if(Math.abs(zo-z)>=TOL)edge++;
        else if(Math.abs(zo-z0)>REACH)cut++;
        else{inR[o]=1;q[qt++]=o;}
      }
    }
    if(qt>n*0.7||qt<n*0.005||cut>edge*0.5)return null;
    const dv=[];
    for(let j=0;j<qt;j+=3)dv.push(dep[q[j]]);
    dv.sort((a,b)=>a-b);
    const lo=dv[Math.floor(dv.length*0.1)], hi=dv[Math.floor(dv.length*0.9)];
    // most of it lying well away from z0 (the far trees a path joins the
    // walkers to) isn't the layer of what was focused on
    if(z0<lo-0.02||z0>hi+0.02)return null;
    return {depth:(lo+hi)/2,spread:Math.min(0.12,(hi-lo)/2),area:qt/n};
  }
  // the layer at a point you tapped, worked out once per point
  function lensLayerAt(item,u,v){
    const A=item._lens, map=item._lensLayer||(item._lensLayer=new Map()), key=u.toFixed(4)+','+v.toFixed(4);
    if(!map.has(key)){
      const x=Math.max(0,Math.min(A.mw-1,Math.round(u*A.mw-0.5))), y=Math.max(0,Math.min(A.mh-1,Math.round(v*A.mh-0.5)));
      map.set(key,depthLayer(A.depthF,A.mw,A.mh,[y*A.mw+x],lensSampleMap(A.depthF,A,u,v)));
    }
    return map.get(key);
  }

  // What the photo already holds sharp. An edge's crispness shows in how
  // much of its contrast a slight blur takes away (the re-blur ratio of
  // Zhuo and Sim): much from a sharp edge, little from one already soft;
  // from it comes the edge's own blur radius. Over each distance, that
  // radius is smallest where the lens was focused: on the butterfly and
  // the stem before it, not the flowers behind. The distances nearly as
  // sharp as the sharpest, lo..hi, are what the photographer meant to be
  // sharp, and stay so. A photo sharp nearly all through, as most
  // landscapes are, or only in a sliver, tells nothing: null. pt: where
  // the crisp edges in that range gather, favouring the middle, as the
  // likely place of the subject.
  function aiFocus(img,dep,mw,mh){
    const n=mw*mh, cv=newCanvas(mw,mh), g=cv.getContext('2d',RF);
    g.imageSmoothingQuality='high'; g.drawImage(img,0,0,mw,mh);
    const d=g.getImageData(0,0,mw,mh).data;
    const Y=new Float32Array(n), Yb=new Float32Array(n), tmp=new Float32Array(n), t2=new Float32Array(n), R=new Float32Array(n);
    for(let p=0,i=0;p<n;p++,i+=4)Y[p]=0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2];
    boxBlurLuma(Y,tmp,t2,mw,mh,1); boxBlurLuma(t2,tmp,Yb,mw,mh,1);
    const NB=20, sum=new Float64Array(NB), cnt=new Float64Array(NB);
    for(let y=2;y<mh-2;y++)for(let x=2;x<mw-2;x++){
      const p=y*mw+x, gx=Y[p+1]-Y[p-1], gy=Y[p+mw]-Y[p-mw], g1=Math.sqrt(gx*gx+gy*gy);
      if(g1<16)continue;                       // edges only
      // not where the depth changes fast: at an outline it is only a guess
      if(Math.max(Math.abs(dep[p+2]-dep[p-2]),Math.abs(dep[p+2*mw]-dep[p-2*mw]))>0.048)continue;
      const bx=Yb[p+1]-Yb[p-1], by=Yb[p+mw]-Yb[p-mw];
      const r=Math.min(4,g1/(Math.sqrt(bx*bx+by*by)+1e-3)), b=Math.min(NB-1,(dep[p]*NB)|0);
      R[p]=r; sum[b]+=r; cnt[b]++;
    }
    // the blur radius at each distance with edges enough to judge: an edge
    // blurred by s has a ratio of sqrt(s*s+v)/s, v (1.33) the re-blur's
    const sig=new Array(NB).fill(null);
    let best=Infinity;
    for(let b=0;b<NB;b++)if(cnt[b]>=n*0.003){
      const m=sum[b]/cnt[b];
      sig[b]=1.155/Math.sqrt(Math.max(1e-3,m*m-1)); best=Math.min(best,sig[b]);
    }
    if(!(best<Infinity))return null;
    let b0=-1, b1=-1;
    for(let b=0;b<NB;b++)if(sig[b]!=null&&sig[b]<=best*1.4){if(b0<0)b0=b;b1=b;}
    // the crisp edges' own depths in those distances
    const rc=Math.sqrt(1+Math.pow(1.155/(best*1.4),2)), zl=b0/NB, zh=(b1+1)/NB, F=new Float32Array(n), zs=[];
    let inr=0;
    for(let p=0;p<n;p++){
      const z=dep[p];
      if(z<zl||z>=zh)continue;
      inr++;
      if(R[p]>=rc){F[p]=1; if(p&1)zs.push(z);}
    }
    if(zs.length<20)return null;
    zs.sort((a,b)=>a-b);
    let lo=zs[Math.floor(zs.length*0.03)], hi=zs[Math.floor(zs.length*0.97)];
    const frac=inr/n;
    if(frac>0.85||frac<0.04||hi-lo>0.7)return null;
    // where those edges gather
    const Fs=new Float32Array(n), rw=Math.max(3,Math.round(Math.max(mw,mh)*0.03));
    boxBlurLuma(F,tmp,Fs,mw,mh,rw);
    let top=-1e9, bp=-1;
    for(let y=Math.floor(mh*0.08);y<mh*0.92;y+=2)for(let x=Math.floor(mw*0.08);x<mw*0.92;x+=2){
      const p=y*mw+x, dx=x/mw-0.5, dy=y/mh-0.5, s=Fs[p]*(1-0.8*(dx*dx+dy*dy));
      if(s>top){top=s;bp=p;}
    }
    const pt=bp>=0&&Fs[bp]>0.02?[((bp%mw)+0.5)/mw,(Math.floor(bp/mw)+0.5)/mh]:null;
    // A photo with some distance clearly blurred was taken with the depth of
    // field it shows, and keeps all of lo..hi sharp. One with none (a
    // phone's, most often) was sharp all through: that says nothing about
    // what was meant to be sharp beyond the subject. There only the run of
    // sharp distances the subject stands in is kept, so a calf standing
    // further back, sharp in the photo, still blurs as a lens would blur it
    let worst=0;
    for(const s of sig)if(s!=null&&s>worst)worst=s;
    if(pt&&worst<best*1.8){
      // the subject's distance: the middle of the crisp edges round pt
      const cx=bp%mw, cy=Math.floor(bp/mw), zv=[];
      for(let y=Math.max(0,cy-rw);y<=Math.min(mh-1,cy+rw);y++)for(let x=Math.max(0,cx-rw);x<=Math.min(mw-1,cx+rw);x++){
        const p=y*mw+x; if(F[p])zv.push(dep[p]);
      }
      zv.sort((a,b)=>a-b);
      const ok=b=>b>=0&&b<NB&&sig[b]!=null&&sig[b]<=best*1.4;
      let sb=zv.length?Math.min(NB-1,(zv[zv.length>>1]*NB)|0):-1;
      if(sb>=0&&!ok(sb))sb=ok(sb-1)?sb-1:ok(sb+1)?sb+1:-1;
      if(sb>=0){
        let r0=sb, r1=sb;
        while(ok(r0-1))r0--;
        while(ok(r1+1))r1++;
        const zl2=r0/NB, zh2=(r1+1)/NB, z2=[];
        for(let p=1;p<n;p+=2)if(F[p]&&dep[p]>=zl2&&dep[p]<zh2)z2.push(dep[p]);
        if(z2.length>=20){
          z2.sort((a,b)=>a-b);
          lo=z2[Math.floor(z2.length*0.03)]; hi=z2[Math.floor(z2.length*0.97)];
        }
      }
    }
    return {lo,hi,pt};
  }

  // Depth and the person matte for one photo (the original, so the maps
  // stay in its own coordinates). Results live on the photo's queue item,
  // never in edits.
  async function aiAnalyse(item,onProgress){
    const img=item.img;
    const W=img.naturalWidth||img.width, H=img.naturalHeight||img.height;
    onProgress({text:'Finding what\u2019s near and far\u2026',frac:0.3});
    await nextPaint();
    const [dw,dh]=aiDims(W,H,COARSE?392:518,14,false);
    const dep=await aiRunImage('depth',img,dw,dh,[0.485,0.456,0.406],[0.229,0.224,0.225]);
    // relative inverse depth, any scale: spread its middle 98% over 0..1
    const smp=[]; const step=Math.max(1,Math.floor(dep.data.length/20000));
    for(let i=0;i<dep.data.length;i+=step)smp.push(dep.data[i]);
    smp.sort((a,b)=>a-b);
    const lo=smp[Math.floor(smp.length*0.01)], hi=smp[Math.floor(smp.length*0.99)]||lo+1, span=Math.max(1e-6,hi-lo);
    onProgress({text:'Finding the subject\u2026',frac:0.75});
    await nextPaint();
    const [sw,sh]=aiDims(W,H,512,32,true,768);
    const mat=await aiRunImage('subject',img,sw,sh,[0.5,0.5,0.5],[0.5,0.5,0.5]);
    // pack: R depth, G subject, B refine (128 = untouched)
    const [mw,mh]=aiDims(W,H,768,1,false);
    const D=mapToBytes(dep.data,dep.w,dep.h,mw,mh,v=>Math.max(0,Math.min(255,(v-lo)/span*255)));
    const M=mapToBytes(mat.data,mat.w,mat.h,mw,mh,v=>Math.max(0,Math.min(255,v*255)));
    // Open sky is the one thing the depth model puts at exactly nothing; the
    // rest, however far, comes out a little above it (see selSky)
    const N=mapToBytes(dep.data,dep.w,dep.h,mw,mh,v=>Math.max(0,255*(1-v/(0.03*Math.max(1e-6,hi))))), noneF=new Uint8Array(mw*mh);
    for(let p=0;p<mw*mh;p++)noneF[p]=N[p*4];
    const base=new Uint8ClampedArray(mw*mh*4), depthF=new Float32Array(mw*mh), matteF=new Float32Array(mw*mh);
    let subj=0; const sd=[];
    for(let p=0;p<mw*mh;p++){
      base[p*4]=D[p*4]; base[p*4+1]=M[p*4]; base[p*4+2]=128; base[p*4+3]=255;
      depthF[p]=D[p*4]/255; matteF[p]=M[p*4]/255;
      if(matteF[p]>0.5){subj++; if(p%3===0)sd.push(depthF[p]);}
    }
    sd.sort((a,b)=>a-b);
    // MODNet is trained on people; on other photos it can mark odd areas. A
    // subject must be a sensible size, nearer than most of the scene, and
    // stand in front of what is around it (see matteFitsDepth)
    const all=[]; for(let p=0;p<mw*mh;p+=7)all.push(depthF[p]); all.sort((a,b)=>a-b);
    const found=subj>mw*mh*0.015&&subj<mw*mh*0.85&&sd.length>0&&
      sd[Math.floor(sd.length/2)]>=all[Math.floor(all.length*0.45)]&&
      matteFitsDepth(matteF,depthF,mw,mh);
    // With no one in the photo, focus holds what the photo already holds
    // sharp, and the outline model is shown where its crispest edges gather
    // (see aiFocus). Failing that, focus goes to the nearer things in the
    // middle, and the outline model to the nearest sizeable thing,
    // favouring the middle of the frame. A scene with nothing standing out,
    // like a landscape, gets no outline
    const foc=found?null:aiFocus(img,depthF,mw,mh);
    let autoDepth, autoSpread=0, auto=null;
    if(foc){
      autoDepth=(foc.lo+foc.hi)/2; autoSpread=Math.min(0.25,(foc.hi-foc.lo)/2); auto=foc.pt;
    }else{
      const mid=[];
      for(let y=Math.floor(mh*0.3);y<mh*0.7;y+=2)for(let x=Math.floor(mw*0.3);x<mw*0.7;x+=2)mid.push(depthF[y*mw+x]);
      mid.sort((a,b)=>a-b);
      autoDepth=mid[Math.floor(mid.length*0.8)]||0.6;
      {
        // ...and holds all of the layer those things belong to
        const seeds=[];
        for(let y=Math.floor(mh*0.3);y<mh*0.7;y+=2)for(let x=Math.floor(mw*0.3);x<mw*0.7;x+=2){
          const p=y*mw+x; if(Math.abs(depthF[p]-autoDepth)<0.01)seeds.push(p);
        }
        const lay=depthLayer(depthF,mw,mh,seeds,autoDepth);
        if(lay){autoDepth=lay.depth;autoSpread=lay.spread;}
      }
      if(!found){
        const Ds=new Float32Array(mw*mh), tmp=new Float32Array(mw*mh);
        boxBlurLuma(depthF,tmp,Ds,mw,mh,Math.max(2,Math.round(Math.max(mw,mh)*0.03)));
        let best=-1e9, bp=-1;
        for(let y=Math.floor(mh*0.1);y<mh*0.9;y+=2)for(let x=Math.floor(mw*0.1);x<mw*0.9;x+=2){
          const dx=x/mw-0.5, dy=y/mh-0.5, s=Ds[y*mw+x]-0.6*(dx*dx+dy*dy);
          if(s>best){best=s;bp=y*mw+x;}
        }
        if(bp>=0&&Ds[bp]-all[Math.floor(all.length*0.5)]>0.12)
          auto=[((bp%mw)+0.5)/mw,(Math.floor(bp/mw)+0.5)/mh];
      }
    }
    // The person's distance, and how far they reach either side of it (a
    // face turned away, an arm held out), from the middle of the depths in
    // the matte, leaving out what lies well away from their median, such as
    // someone further back; focus holds all of that range
    let sDepth=null, sSpread=0;
    if(found){
      const med=sd[sd.length>>1], core=sd.filter(z=>Math.abs(z-med)<=0.2);
      const lo=core[Math.floor(core.length*0.1)], hi=core[Math.floor(core.length*0.9)];
      sDepth=(lo+hi)/2; sSpread=Math.min(0.15,(hi-lo)/2);
    }
    // Where the focus ring stands while the AI chooses the focus: on a
    // person, the middle of the top of the matte, where a face usually is
    // (snapped onto the matte, so it never sits between two people); else
    // the point found above; failing that, where most of the focused
    // distance gathers, favouring the middle of the frame
    let autoPt=null;
    const at=p=>[((p%mw)+0.5)/mw,(Math.floor(p/mw)+0.5)/mh];
    if(found){
      let y0=-1, y1=-1;
      for(let y=0;y<mh&&y0<0;y++)for(let x=0;x<mw;x++)if(matteF[y*mw+x]>0.5){y0=y;break;}
      for(let y=mh-1;y>=0&&y1<0;y--)for(let x=0;x<mw;x++)if(matteF[y*mw+x]>0.5){y1=y;break;}
      const yb=y0+Math.max(1,Math.round((y1-y0)*0.3));
      let sx=0, sy=0, cnt=0;
      for(let y=y0;y<=yb;y++)for(let x=0;x<mw;x++)if(matteF[y*mw+x]>0.5){sx+=x;sy+=y;cnt++;}
      if(cnt){
        const mx=sx/cnt, my=sy/cnt;
        let bd=Infinity, bp=-1;
        for(let y=y0;y<=yb;y++)for(let x=0;x<mw;x++){
          const p=y*mw+x;
          if(matteF[p]<=0.5)continue;
          const dd=(x-mx)*(x-mx)+(y-my)*(y-my);
          if(dd<bd){bd=dd;bp=p;}
        }
        if(bp>=0)autoPt=at(bp);
      }
    }else if(auto)autoPt=auto;
    if(!autoPt){
      const n=mw*mh, I=new Float32Array(n), Is=new Float32Array(n), tmp=new Float32Array(n), tol=Math.max(0.03,autoSpread);
      for(let p=0;p<n;p++)I[p]=Math.abs(depthF[p]-autoDepth)<=tol?1:0;
      boxBlurLuma(I,tmp,Is,mw,mh,Math.max(3,Math.round(Math.max(mw,mh)*0.03)));
      let top=-1, bp=-1;
      for(let y=Math.floor(mh*0.1);y<mh*0.9;y+=2)for(let x=Math.floor(mw*0.1);x<mw*0.9;x+=2){
        const p=y*mw+x, dx=x/mw-0.5, dy=y/mh-0.5, s=Is[p]*(1-0.8*(dx*dx+dy*dy));
        if(I[p]&&s>top){top=s;bp=p;}
      }
      if(bp>=0)autoPt=at(bp);
    }
    item._lens={ready:true,ver:'L'+(++devSeq),base,mw,mh,W,H,depthF,matteF,noneF,
      subjectFound:found,subjectDepth:sDepth,subjectSpread:sSpread,autoDepth,autoSpread,auto,autoSharp:!!foc,autoPt};
    item._lensMaps=null;
    return item._lens;
  }

  // Start (or join) the analysis of one photo
  function lensEnsure(item,onProgress){
    if(!item)return Promise.resolve(null);
    if(item._lens&&item._lens.ready)return Promise.resolve(item._lens);
    const subs=item._lensSubs||(item._lensSubs=new Set());
    if(onProgress)subs.add(onProgress);
    if(item._lensPromise)return item._lensPromise;
    const prog=p=>subs.forEach(f=>f(p));
    item._lensPromise=aiLoad(prog).then(()=>aiAnalyse(item,prog))
      .finally(()=>{item._lensPromise=null;subs.clear();});
    return item._lensPromise;
  }

  // ── Outlining a subject (SlimSAM) ──
  // The photo is encoded once, which takes a few seconds; every tap after
  // that takes a fraction of one. For a point the model offers three
  // outlines (a part, the thing, the thing and what it touches); the
  // largest it is fairly sure of, that isn't most of the photo, is the
  // subject.
  function samEncode(item){
    if(item._sam)return Promise.resolve(item._sam);
    if(item._samP)return item._samP;
    const job=(async()=>{
      const img=item.img, W=img.naturalWidth||img.width, H=img.naturalHeight||img.height;
      const s=1024/Math.max(W,H), nw=Math.max(1,Math.round(W*s)), nh=Math.max(1,Math.round(H*s));
      const c=newCanvas(nw,nh), g=c.getContext('2d',RF);
      g.imageSmoothingQuality='high'; g.drawImage(img,0,0,nw,nh);
      const d=g.getImageData(0,0,nw,nh).data, N=1024*1024, t=new Float32Array(3*N);
      // normalised as ImageNet; the padding out to a 1024 square stays 0
      for(let y=0;y<nh;y++)for(let x=0;x<nw;x++){
        const i=(y*nw+x)*4, q=y*1024+x;
        t[q]=(d[i]/255-0.485)/0.229; t[N+q]=(d[i+1]/255-0.456)/0.224; t[2*N+q]=(d[i+2]/255-0.406)/0.225;
      }
      const r=await aiRun('samEnc',{pixel_values:{type:'float32',data:t,dims:[1,3,1024,1024]}},[t.buffer]);
      // the positions are the same for every photo: one copy does for a batch
      ai.samPos=ai.samPos||r.image_positional_embeddings;
      return item._sam={emb:r.image_embeddings,pos:ai.samPos,s,W,H};
    })();
    item._samP=job;
    job.then(()=>{item._samP=null;},()=>{item._samP=null;});
    return job;
  }
  function maskMedianDepth(m,dep,n){
    const v=[];
    for(let p=0;p<n;p+=2)if(m[p]>0.5)v.push(dep[p]);
    if(v.length<10)return null;
    v.sort((a,b)=>a-b);
    return v[v.length>>1];
  }
  // Fill holes the model left inside an outline (the spots on a wing), but
  // not gaps where the background shows through, which are further away,
  // nor something nearer that lies across it
  function maskFillHoles(m,mw,mh,dep,fd){
    const n=mw*mh, lab=new Uint8Array(n), q=new Int32Array(n);
    let qt=0;
    const seed=p=>{if(!lab[p]&&m[p]<=0.5){lab[p]=1;q[qt++]=p;}};
    const grow=()=>{
      for(let qh=0;qh<qt;qh++){
        const p=q[qh], x=p%mw;
        if(x>0)seed(p-1); if(x<mw-1)seed(p+1); if(p>=mw)seed(p-mw); if(p<n-mw)seed(p+mw);
      }
    };
    // the outside, reached from the edges of the photo
    for(let x=0;x<mw;x++){seed(x);seed((mh-1)*mw+x);}
    for(let y=0;y<mh;y++){seed(y*mw);seed(y*mw+mw-1);}
    grow();
    // anything else outside the outline is enclosed by it
    for(let s=0;s<n;s++){
      if(lab[s]||m[s]>0.5)continue;
      qt=0; seed(s); grow();
      let sum=0;
      for(let j=0;j<qt;j++)sum+=dep[q[j]];
      const z=sum/qt;
      if(z>=fd-0.08&&z<=fd+0.12)for(let j=0;j<qt;j++)m[q[j]]=1;
    }
  }
  // The decoder's masks for some points (label 1: part of it, 0: not), on
  // the maps' grid, with their scores and areas
  async function samDecode(A,S,pts,lbl){
    const r=await aiRun('samDec',{
      input_points:{type:'float32',data:new Float32Array(pts.map((c,i)=>c*(i&1?S.H:S.W)*S.s)),dims:[1,1,lbl.length,2]},
      input_labels:{type:'int64',data:BigInt64Array.from(lbl,BigInt),dims:[1,1,lbl.length]},
      image_embeddings:{type:'float32',data:S.emb.data,dims:S.emb.dims},
      image_positional_embeddings:{type:'float32',data:S.pos.data,dims:S.pos.dims}});
    const sc=r.iou_scores.data, pm=r.pred_masks.data, dm=r.pred_masks.dims;
    const G=dm[dm.length-1], GH=dm[dm.length-2], f=1024/G, {mw,mh}=A, n=mw*mh;
    // the masks are logits on a grid over the padded 1024 square
    const gxs=new Float32Array(mw), gys=new Float32Array(mh);
    for(let x=0;x<mw;x++){const g=((x+0.5)/mw*S.W*S.s)/f-0.5;gxs[x]=g<0?0:g>G-1?G-1:g;}
    for(let y=0;y<mh;y++){const g=((y+0.5)/mh*S.H*S.s)/f-0.5;gys[y]=g<0?0:g>GH-1?GH-1:g;}
    const cands=[];
    for(let k=0;k<sc.length;k++){
      const off=k*G*GH, m=new Float32Array(n);
      let area=0;
      for(let y=0;y<mh;y++){
        const gy=gys[y], y0=gy|0, y1=y0<GH-1?y0+1:y0, fy=gy-y0, r0=off+y0*G, r1=off+y1*G;
        for(let x=0;x<mw;x++){
          const gx=gxs[x], x0=gx|0, x1=x0<G-1?x0+1:x0, fx=gx-x0;
          const l=(pm[r0+x0]*(1-fx)+pm[r0+x1]*fx)*(1-fy)+(pm[r1+x0]*(1-fx)+pm[r1+x1]*fx)*fy;
          // the logits aren't a matte: where the model is unsure (a stem
          // across a wing) they sit a little below 0, so take them crisply
          const val=1/(1+Math.exp(-3*l));
          m[y*mw+x]=val; if(val>0.5)area++;
        }
      }
      cands.push({score:sc[k],area:area/n,m});
    }
    return cands;
  }
  // The outline at (u,v), as {mask: bytes on the maps' grid, depth, ...}, or
  // null when nothing there looks like a subject. auto: no one tapped, so
  // be stricter: it must stand in front of what's around it
  async function samOutline(item,u,v,auto){
    const A=item._lens, S=await samEncode(item), {mw,mh}=A, n=mw*mh;
    // of the masks offered, the largest the model is sure of: one point is
    // ambiguous (a spot, the wing, the butterfly) and the whole is wanted
    const pick=cands=>{
      const ok=cands.filter(c=>c.score>=(auto?0.8:0.7)&&c.area>=0.0008&&c.area<=(auto?0.4:0.6));
      ok.sort((a,b)=>b.area-a.area);
      return ok[0]||null;
    };
    let best=pick(await samDecode(A,S,[u,v],[1]));
    if(!best)return null;
    // Something nearer lying across the subject (a stem over a wing) is
    // sometimes taken in with it. Then ask again, with a point on that
    // marked as not part of it, so it blurs as the near thing it is
    {
      const m=best.m, dv=[];
      for(let p=0;p<n;p+=2)if(m[p]>0.5)dv.push(A.depthF[p]);
      if(dv.length<10)return null;
      dv.sort((a,b)=>a-b);
      const zc=dv[Math.floor(dv.length*0.75)]+0.1;
      let cnt=0, bp=-1, be=0;
      for(let p=0;p<n;p++)if(m[p]>0.5){const e=A.depthF[p]-zc;if(e>0){cnt++;if(e>be){be=e;bp=p;}}}
      if(bp>=0&&cnt>=Math.max(30,best.area*n*0.01)){
        const again=pick(await samDecode(A,S,[u,v,(bp%mw+0.5)/mw,((bp/mw|0)+0.5)/mh],[1,0]));
        if(again&&again.area>=best.area*0.5)best=again;
      }
    }
    const m=best.m;
    const med=maskMedianDepth(m,A.depthF,n);
    if(med==null)return null;
    maskFillHoles(m,mw,mh,A.depthF,med);
    const dv=[];
    for(let p=0;p<n;p+=2)if(m[p]>0.5)dv.push(A.depthF[p]);
    dv.sort((a,b)=>a-b);
    const depth=dv[dv.length>>1], p10=dv[Math.floor(dv.length*0.1)], p90=dv[Math.floor(dv.length*0.9)];
    // a surface running away from the camera (the ground, a wall) is
    // focused by depth instead, so it still softens with distance
    if(p90-p10>0.35)return null;
    if(auto&&A.autoSharp){
      if(Math.abs(depth-A.autoDepth)>A.autoSpread+0.08)return null;
    }else if(auto){
      const bin=new Float32Array(n), grown=new Float32Array(n);
      for(let p=0;p<n;p++)bin[p]=m[p]>0.5?1:0;
      morph(bin,grown,mw,mh,Math.max(3,Math.round(Math.max(mw,mh)*0.04)),true);
      const rv=[];
      for(let p=0;p<n;p+=2)if(grown[p]>0&&!bin[p])rv.push(A.depthF[p]);
      if(rv.length<10)return null;
      rv.sort((a,b)=>a-b);
      if(depth<rv[rv.length>>1]+0.06)return null;
    }
    const mask=new Uint8Array(n);
    for(let p=0;p<n;p++)mask[p]=Math.round(m[p]*255);
    // focus at the middle of its depths, holding all of it (see lensBand)
    return {mask,depth:(p10+p90)/2,spread:Math.min(0.15,(p90-p10)/2),area:best.area,score:best.score};
  }
  let lensOutlineText='';
  async function lensOutlineRun(item,focus,auto){
    const say=t=>{lensOutlineText=t;if(queue[queueIdx]===item)syncLensUI();};
    const what=auto?'Outlining the subject\u2026':'Outlining what you tapped\u2026';
    say(what);
    await aiLoad(p=>{if(/^Downloading/.test(p.text))say(p.text);},['samEnc','samDec'],'the outlining model');
    say(what);
    return samOutline(item,focus[0],focus[1],auto);
  }
  function lensObjKey(f,auto){return (auto?'a':'t')+f[0].toFixed(4)+','+f[1].toFixed(4);}
  // The outline at a focus point: worked out once, started the first time
  // it's asked for. e.obj stays null while it's being worked out, and when
  // nothing there looks like a subject (focus then goes by depth alone).
  function lensObjFor(item,focus,auto){
    const map=item._lensObj||(item._lensObj=new Map()), key=lensObjKey(focus,auto);
    let e=map.get(key);
    if(!e){
      e={key,obj:null,done:false,failed:false,p:null};
      map.set(key,e);
      e.p=lensOutlineRun(item,focus,auto)
        .then(o=>{e.obj=o;},err=>{e.failed=true;console.warn('Lens blur outline:',err);})
        .then(()=>{
          e.done=true; e.p=null;
          if(queue[queueIdx]!==item)return;
          // the outline the focus uses has come: show what it keeps sharp
          if(e.obj&&edits.lens&&lensObjCurrent(item,edits.lens)===e)lensFlashPending=true;
          syncLensUI(); scheduleDraw();
        });
    }
    return e;
  }
  // the outline the current focus depends on, if any
  function lensObjCurrent(item,L){
    const A=item._lens, map=item._lensObj;
    if(!map)return null;
    if(L.focus){
      if(A.subjectFound&&lensSampleMap(A.matteF,A,L.focus[0],L.focus[1])>0.5)return null;
      return map.get(lensObjKey(L.focus,false))||null;
    }
    if(!A.subjectFound&&A.auto)return map.get(lensObjKey(A.auto,true))||null;
    return null;
  }
  // resolves once the outline this edit needs is done (an export waits)
  function lensObjSettled(item,L){
    if(!item||!L||!L.on||!(item._lens&&item._lens.ready))return Promise.resolve();
    lensInfo(item,L);
    const ps=[];
    if(item._lensObj)item._lensObj.forEach(e=>{if(e.p)ps.push(e.p);});
    return Promise.all(ps);
  }

  // ── Lens maps for the current edit ──
  // An outlined subject stands in for the person matte. Refine strokes are
  // painted into the B channel; with perspective on, the maps go through
  // the same warp as the photo.
  function lensMapsFor(item,L,orient,info){
    const A=item._lens, obj=info&&info.obj;
    const gs=geoSig(edits,orient);
    const key=A.ver+'|'+gs+'|'+(obj?info.objKey:'')+'|'+JSON.stringify(L.strokes||[]);
    if(item._lensMaps&&item._lensMaps.key===key)return item._lensMaps;
    const {mw,mh,W,H}=A, data=new Uint8ClampedArray(A.base);
    if(obj){const m=obj.mask;for(let p=0;p<mw*mh;p++)data[p*4+1]=m[p];}
    (L.strokes||[]).forEach(st=>{
      const pts=st.pts.map(q=>[q[0]*mw,q[1]*mh]);
      const r=Math.max(1,st.size*Math.min(W,H)*(mw/W));
      let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
      pts.forEach(q=>{x0=Math.min(x0,q[0]);y0=Math.min(y0,q[1]);x1=Math.max(x1,q[0]);y1=Math.max(y1,q[1]);});
      const target=st.mode==='sharp'?0:255;
      for(let y=Math.max(0,Math.floor(y0-r));y<Math.min(mh,Math.ceil(y1+r));y++)
        for(let x=Math.max(0,Math.floor(x0-r));x<Math.min(mw,Math.ceil(x1+r));x++){
          const d=distPoly(x+0.5,y+0.5,pts);
          if(d>=r)continue;
          const a=d<=r*0.65?1:1-smooth((d-r*0.65)/(r*0.35));
          const i=(y*mw+x)*4+2;
          data[i]=data[i]+(target-data[i])*a;
        }
    });
    let out=data;
    if(geoActive(edits)){
      out=new Uint8ClampedArray(data.length);
      warpData(data,out,mw,mh,mw/W,buildGeoCached(item,edits,orient,W,H));
    }
    const cv=newCanvas(mw,mh), g=cv.getContext('2d',RF), id=g.createImageData(mw,mh);
    id.data.set(out); g.putImageData(id,0,0);
    item._lensMaps={key,canvas:cv,data:out};
    return item._lensMaps;
  }
  function lensSampleMap(F,A,u,v){
    const x=Math.max(0,Math.min(A.mw-1,Math.round(u*A.mw-0.5))), y=Math.max(0,Math.min(A.mh-1,Math.round(v*A.mh-0.5)));
    const vals=[];
    for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
      const xx=Math.max(0,Math.min(A.mw-1,x+dx)), yy=Math.max(0,Math.min(A.mh-1,y+dy));
      vals.push(F[yy*A.mw+xx]);
    }
    vals.sort((a,b)=>a-b);
    return vals[12];
  }
  // Where focus sits, which subject is kept crisp (kind: 'person',
  // 'object' for an outline, or null), and its outline. A tap on the
  // person uses MODNet's matte, which follows hair; anywhere else the
  // outline model draws round what was tapped.
  function lensInfo(item,L){
    const A=item._lens, band=lensBand(L), keep=L.protect!==false;
    let fd, hs=0, onSubject=false;
    if(L.focus){
      onSubject=A.subjectFound&&lensSampleMap(A.matteF,A,L.focus[0],L.focus[1])>0.5;
      if(onSubject){fd=A.subjectDepth;hs=A.subjectSpread||0;}
      else{
        const e=lensObjFor(item,L.focus,false);
        if(e.obj)return {fd:e.obj.depth,protect:keep,kind:'object',obj:e.obj,objKey:e.key,hs:e.obj.spread||0};
        // nothing outlined there (yet): the layer the tapped point is in
        const lay=lensLayerAt(item,L.focus[0],L.focus[1]);
        if(lay){fd=lay.depth;hs=lay.spread;}
        else fd=lensSampleMap(A.depthF,A,L.focus[0],L.focus[1]);
      }
    }else if(A.subjectFound){fd=A.subjectDepth;hs=A.subjectSpread||0;onSubject=true;}
    else{
      if(A.auto){
        const e=lensObjFor(item,A.auto,true), o=e.obj;
        if(o&&A.autoSharp){
          // the outline, and with it all the photo holds sharp
          const lo=Math.min(o.depth-(o.spread||0),A.autoDepth-A.autoSpread), hi=Math.max(o.depth+(o.spread||0),A.autoDepth+A.autoSpread);
          return {fd:(lo+hi)/2,protect:keep,kind:'object',obj:o,objKey:e.key,hs:Math.min(0.25,(hi-lo)/2)};
        }
        if(o)return {fd:o.depth,protect:keep,kind:'object',obj:o,objKey:e.key,hs:o.spread||0};
      }
      fd=A.autoDepth!=null?A.autoDepth:0.6; hs=A.autoSpread||0;
    }
    const inFocus=A.subjectFound&&(onSubject||Math.abs(A.subjectDepth-fd)<band.hw+hs+(A.subjectSpread||0)+0.06);
    return {fd,protect:keep&&inFocus,kind:inFocus?'person':null,hs};
  }

  // ══ AI: FILLING WHAT WAS REMOVED ═════════════
  // In a large hole PatchMatch finds nothing that fits as a whole and averages
  // what comes close, which in grass, leaves or water is a smooth smudge. LaMa
  // carries the surroundings on instead, their texture included. It works on a
  // square of 512 px, so where the photo has more than that to show, what is
  // finer is borrowed, a small block at a time, from wherever in the photo looks
  // most like the model's picture. The result is held the way PatchMatch's is, a
  // place to copy from and a difference to add for every pixel, so the preview
  // and the export draw it with the same code and match.
  //
  // A spot filled like this has ai set: 1 to 4, for which of the model's answers
  // it shows. It carries the answer with it (pic), so a draft or a photo opened
  // again looks the same and needs neither the model nor the wait, and so the
  // last answer stays while another is on its way or if it can't be had. Spots
  // without ai are PatchMatch's, as all of them were before this. PatchMatch also
  // shows while the first answer is being made, and wherever there can be none.
  const FILL_N=512;                 // the model's square
  const FILL_RUN='ttl_ai_fill_running';
  const fills={jobs:new Map(),busy:false,text:'',loading:false,here:null,asked:false,shy:false,idle:0,warned:0};
  // Set while the model works, and cleared after, or when the page is put away.
  // Found still set, it took the page down with it (a phone short of memory): it
  // then waits to be asked, and leaves the graphics chip alone
  function fillMark(on){try{if(on)localStorage.setItem(FILL_RUN,'1');else localStorage.removeItem(FILL_RUN);}catch(e){}}
  try{fills.shy=localStorage.getItem(FILL_RUN)==='1';}catch(e){}
  if(fills.shy)ai.fill.noGpu=true;
  window.addEventListener('pagehide',()=>{if(fills.busy)fillMark(false);});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&fills.busy)fillMark(false);});
  // whether this device has the model already
  function fillLook(){
    if(fills.here!==null)return;
    fills.here=false;
    if(typeof caches!=='undefined')
      caches.match(AI_MODELS.fill.url,{cacheName:AI_CACHE}).then(r=>{if(r){fills.here=true;syncHealUI();scheduleDraw();}}).catch(()=>{});
  }

  // Where the model looks for a spot: a square of the photo round it, twice its
  // size so there is something to go by. Pixel (i,j) of it sits at photo px
  // ((x+i+0.5)/ws, (y+j+0.5)/ws), as in analysisCrop. It stays inside the photo
  // unless the spot is longer than the photo's short side; what then sticks out
  // is mirrored. A little round the spot (rim, in photo px) is filled too, since
  // what is left there, a shadow or a stray hair, gives a removal away. Feather
  // says how much of that little shows, so the slider needs no new answer, except
  // once when it goes past the usual 40 and a broader rim is called for.
  function fillPlan(sp,W,H){
    const f=sp.feather==null?40:sp.feather, soft=f>40, G=spotGeom(Object.assign({},sp,{feather:soft?100:40}),W,H);
    const x0=G.x0+G.rim, y0=G.y0+G.rim, x1=G.x1-G.rim, y1=G.y1-G.rim;
    const ext=Math.max(x1-x0,y1-y0)+(soft?G.rim:0), lo=Math.min(W,H), turn=sp.ai||1, wide=ext*3.2<lo*1.15;
    let s=Math.max(FILL_N,ext*(turn<3?2.1:wide?3.2:1.45));
    if(s>lo)s=Math.max(lo,Math.min(Math.max(W,H),ext*1.3));
    const ws=FILL_N/s, rim=Math.max(G.rim,(turn<3?7:11)*(soft?2:1)/ws);
    const from=(a,b,L)=>Math.round((s>=L?(L-s)/2:Math.max(0,Math.min(L-s,(a+b-s)/2)))*ws);
    return {G,W,H,ws,rim,fade:rim*(soft?0.5+(f-40)/120:0.15+0.85*f/40),x:from(x0,x1,W),y:from(y0,y1,H),flip:turn%2===0,
      key:[sp.id,turn+(soft?'s':''),W,H].join('|')};
  }
  // How far every pixel is from the nearest one that is on
  function distTo(on,w,h){
    const d=new Float32Array(w*h), D=Math.SQRT2;
    for(let p=0;p<w*h;p++)d[p]=on[p]?0:1e6;
    for(let y=0,p=0;y<h;y++)for(let x=0;x<w;x++,p++){
      let v=d[p]; if(!v)continue;
      if(x)v=Math.min(v,d[p-1]+1);
      if(y){v=Math.min(v,d[p-w]+1);if(x)v=Math.min(v,d[p-w-1]+D);if(x<w-1)v=Math.min(v,d[p-w+1]+D);}
      d[p]=v;
    }
    for(let y=h-1,p=w*h-1;y>=0;y--)for(let x=w-1;x>=0;x--,p--){
      let v=d[p]; if(!v)continue;
      if(x<w-1)v=Math.min(v,d[p+1]+1);
      if(y<h-1){v=Math.min(v,d[p+w]+1);if(x<w-1)v=Math.min(v,d[p+w+1]+D);if(x)v=Math.min(v,d[p+w-1]+D);}
      d[p]=v;
    }
    return d;
  }
  // The spot on that square: how far outside it each pixel is, and how deep in
  function fillShape(P){
    const n=FILL_N, g=newCanvas(n,n).getContext('2d',RF), G=P.G, X=v=>v*P.ws-P.x, Y=v=>v*P.ws-P.y;
    g.lineCap=g.lineJoin='round'; g.beginPath();
    if(G.rings){
      G.rings.forEach(a=>{for(let i=0;i<a.length;i+=2)g[i?'lineTo':'moveTo'](X(a[i]),Y(a[i+1]));g.closePath();});
      g.fill('evenodd');
    }else{
      G.pts.forEach((p,i)=>g[i?'lineTo':'moveTo'](X(p[0]),Y(p[1])));
      if(G.pts.length===1)g.lineTo(X(G.pts[0][0])+0.01,Y(G.pts[0][1]));
      g.lineWidth=2*G.r*P.ws; g.stroke();
    }
    const a=g.getImageData(0,0,n,n).data, on=new Uint8Array(n*n);
    for(let p=0;p<n*n;p++)on[p]=a[p*4+3]>127?1:0;
    return {out:distTo(on,n,n),deep:distTo(on.map(v=>1-v),n,n)};
  }
  // The photo on that square, with the spots before this one in it, and which
  // pixel each shows: itself, or outside the photo the one it mirrors
  function fillCrop(item,spots,idx,P){
    const n=FILL_N, d=analysisCrop(item,spots,idx,P.x,P.y,n,n,P.ws).d, from=new Int32Array(n*n);
    const back=(at,L)=>{
      const a=Math.max(0,-at), b=Math.max(a+1,Math.min(n,Math.round(L*P.ws)-at));
      return Int32Array.from({length:n},(_,i)=>{while(i<a||i>=b)i=i<a?2*a-1-i:2*b-1-i;return i;});
    };
    const bx=back(P.x,P.W), by=back(P.y,P.H);
    for(let y=0,p=0;y<n;y++)for(let x=0;x<n;x++,p++){
      const q=from[p]=by[y]*n+bx[x];
      if(q!==p){d[p*4]=d[q*4];d[p*4+1]=d[q*4+1];d[p*4+2]=d[q*4+2];}
    }
    return {d,from};
  }
  // Whether a spot is one for the AI: too thick for PatchMatch, which starts to
  // smudge at a few hundredths of the photo's height, with something round it to
  // carry on. On a clear sky or a soft background PatchMatch leaves no trace,
  // and the model leaves a faint haze
  function fillFits(item,spots,idx){
    const sp=spots[idx], memo=item._fillFit||(item._fillFit=new Map());
    if(memo.has(sp.id))return memo.get(sp.id);
    const img=item.img, W=img.naturalWidth||img.width, H=img.naturalHeight||img.height;
    const n=FILL_N, P=fillPlan(Object.assign({},sp,{ai:1,feather:40}),W,H), S=fillShape(P), edge=P.rim*P.ws+3;
    let ok=S.deep.reduce((a,v)=>Math.max(a,v),0)/P.ws>=Math.min(W,H)*0.017;
    if(ok){
      // how much a pixel near the spot stands out from the 7 px round it, the
      // middle value, so a few leftover twigs on a sky don't count
      const C=fillCrop(item,spots,idx,P), l=new Float32Array(n*n), v=[];
      for(let p=0;p<n*n;p++)l[p]=0.3*C.d[p*4]+0.59*C.d[p*4+1]+0.11*C.d[p*4+2];
      for(let y=3;y<n-3;y++)for(let x=3+(y&1);x<n-3;x+=2){
        const p=y*n+x, o=S.out[p];
        if(o<edge||o>edge+50||C.from[p]!==p)continue;
        let s=0; for(let j=-3;j<=3;j++)for(let i=-3;i<=3;i++)s+=l[p+j*n+i];
        v.push(Math.abs(l[p]-s/49));
      }
      v.sort((a,b)=>a-b);
      ok=v.length>0&&v[v.length>>1]>=0.9;
    }
    memo.set(sp.id,ok);
    return ok;
  }

  // Ask the model. The square goes in with the spot, and the little round it,
  // marked as missing; the picture that comes back is kept as a small JPEG
  async function fillMake(item,spots,idx,P){
    const n=FILL_N, N=n*n, C=fillCrop(item,spots,idx,P), out=fillShape(P).out, reach=P.rim*P.ws;
    const im=new Float32Array(3*N), mk=new Float32Array(N), to=p=>P.flip?p-p%n+n-1-p%n:p;
    let x0=n, y0=n, x1=-1, y1=-1, hue=0, known=0, lo=255, hi=0;
    for(let p=0;p<N;p++){
      const q=to(p), r=C.d[p*4], g=C.d[p*4+1], b=C.d[p*4+2], x=p%n, y=(p/n)|0;
      im[q]=r/255; im[N+q]=g/255; im[2*N+q]=b/255;
      if(out[C.from[p]]<reach){
        mk[q]=1;
        if(C.from[p]===p){x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
      }else{const l=(r+g+b)/3;hue+=Math.max(r,g,b)-Math.min(r,g,b);known++;lo=Math.min(lo,l);hi=Math.max(hi,l);}
    }
    if(x1<0||!known)throw Object.assign(new Error('Nothing to go by'),{final:true});
    const res=await aiRun('fill',{image:{type:'float32',data:im,dims:[1,3,n,n]},mask:{type:'float32',data:mk,dims:[1,1,n,n]}},[im.buffer,mk.buffer]);
    const o=(res.output||res[Object.keys(res)[0]]).data, w=x1-x0+1, h=y1-y0+1;
    const c=newCanvas(w,h), g=c.getContext('2d',RF), id=g.createImageData(w,h), grey=hue/known<1.5;
    let sum=0;
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const q=to((y0+j)*n+x0+i), k=(j*w+i)*4, r=o[q], v=o[N+q], b=o[2*N+q], l=0.3*r+0.59*v+0.11*b;
      // a black and white photo stays one: the model tints it a little
      id.data[k]=grey?l:r; id.data[k+1]=grey?l:v; id.data[k+2]=grey?l:b; id.data[k+3]=255;
      sum+=(r+v+b)/3;
    }
    // some graphics chips get it wrong: no numbers, or far from anything around
    sum/=w*h;
    if(!(sum>lo-30&&sum<hi+30))throw new Error('The fill came out wrong');
    g.putImageData(id,0,0);
    return {k:P.key,x:x0,y:y0,w,h,src:c.toDataURL('image/jpeg',0.95)};
  }
  // Read a kept picture back in. What was just made goes this way too, so it
  // looks the same now as it will when opened again
  function fillRead(item,pic){
    const all=item._fillPix||(item._fillPix=new Map()), e={pic,data:null};
    all.set(pic.k,e);
    // the oldest go, but none a spot is showing, or the two would keep making
    // room for each other
    const used=new Set(((queue[queueIdx]===item?edits:item.edits||{}).heal||[]).map(s=>s.pic&&s.pic.k));
    for(const k of [...all.keys()])if(all.size>16&&k!==pic.k&&!used.has(k))all.delete(k);
    const im=new Image();
    return new Promise((ok,no)=>{im.onload=ok;im.onerror=()=>no(new Error('unreadable'));im.src=pic.src;}).then(()=>{
      const g=newCanvas(pic.w,pic.h).getContext('2d',RF);
      g.drawImage(im,0,0);
      e.data=g.getImageData(0,0,pic.w,pic.h).data;
    }).catch(err=>{all.delete(pic.k);throw err;});
  }

  // Where each block of a fill borrows its fine texture from. T: the square with
  // the model's picture in it; photo: without; bad: 1 where nothing may be
  // borrowed; box: the part to cover; need: 0 where it won't show. Blocks try
  // places at random, then what suits their neighbours. What counts is the
  // pattern left once the brightness of the surroundings is taken away: that it
  // is alike, as strong, and has no line across it that the picture hasn't.
  function borrowTexture(T,photo,bad,n,box,need){
    const B=16, M=4, F=B+2*M, N=n*n;
    let seed=0x9e3779b9;
    const rnd=()=>{seed^=seed<<13;seed>>>=0;seed^=seed>>>17;seed^=seed<<5;seed>>>=0;return seed/4294967296;};
    const S=new Int32Array((n+1)*(n+1));
    for(let y=0;y<n;y++){let r=0;for(let x=0;x<n;x++){r+=bad[y*n+x];S[(y+1)*(n+1)+x+1]=S[y*(n+1)+x+1]+r;}}
    const clear=(x,y)=>x>=0&&y>=0&&x+F<=n&&y+F<=n&&
      !(S[(y+F)*(n+1)+x+F]-S[y*(n+1)+x+F]-S[(y+F)*(n+1)+x]+S[y*(n+1)+x]);
    const spots=[];
    for(let y=0;y+F<=n;y+=2)for(let x=0;x+F<=n;x+=2)if(clear(x,y))spots.push(y*n+x);
    if(!spots.length)return null;
    const split=A=>{
      const l=new Float32Array(N), t=new Float32Array(N), b=new Float32Array(N), R=4, K=2*R+1;
      const at=i=>i<0?0:i>n-1?n-1:i;
      for(let p=0;p<N;p++)l[p]=0.3*A[p*4]+0.59*A[p*4+1]+0.11*A[p*4+2];
      for(let y=0;y<n;y++){let s=0;for(let x=-R;x<=R;x++)s+=l[y*n+at(x)];for(let x=0;x<n;x++){t[y*n+x]=s/K;s+=l[y*n+at(x+R+1)]-l[y*n+at(x-R)];}}
      for(let x=0;x<n;x++){let s=0;for(let y=-R;y<=R;y++)s+=t[at(y)*n+x];for(let y=0;y<n;y++){b[y*n+x]=s/K;s+=t[at(y+R+1)*n+x]-t[at(y-R)*n+x];}}
      for(let p=0;p<N;p++)l[p]-=b[p];
      return {l,b};
    };
    const a=split(T), c=split(photo), cols=Math.ceil(box.w/B), rows=Math.ceil(box.h/B), K=cols*rows;
    const dx=new Int16Array(K), dy=new Int16Array(K), cost=new Float32Array(K).fill(Infinity), list=[];
    for(let k=0;k<K;k++){
      const i=(k%cols)*B, j=((k/cols)|0)*B;
      let any=false;
      for(let y=j;y<Math.min(j+B,box.h)&&!any;y++)for(let x=i;x<Math.min(i+B,box.w)&&!any;x++)any=need[y*box.w+x]>0;
      if(any)list.push(k);
    }
    const tryAt=(k,ox,oy)=>{
      const x0=box.x+(k%cols)*B-M, y0=box.y+((k/cols)|0)*B-M;
      if(!clear(x0+ox,y0+oy))return;
      let s=0, ea=0, eb=0, ma=0, mb=0, tone=0, m=0;
      for(let y=0;y<F;y+=2)for(let x=(y>>1)&1;x<F;x+=2){
        const X=x0+x, Y=y0+y; if(X<0||Y<0||X>=n||Y>=n)continue;
        const u=Y*n+X, v=(Y+oy)*n+X+ox, f=a.l[u], g=c.l[v], e=a.b[u]-c.b[v];
        s+=(f-g)*(f-g); ea+=f*f; eb+=g*g; tone+=e*e; m++;
        if(f>ma)ma=f; else if(-f>ma)ma=-f;
        if(g>mb)mb=g; else if(-g>mb)mb=-g;
      }
      const r=Math.log((eb/m+2)/(ea/m*1.2+2)), q=Math.max(0,Math.log((mb+5)/(ma*1.2+5)));
      const d=s/(ea+eb+4*m)+0.6*r*r+1.5*q*q+tone/m/900;
      if(d<cost[k]){cost[k]=d;dx[k]=ox;dy[k]=oy;}
    };
    const wander=(k,times)=>{
      for(let t=0;t<times;t++){const q=spots[(rnd()*spots.length)|0];tryAt(k,q%n+M-box.x-(k%cols)*B,((q/n)|0)+M-box.y-((k/cols)|0)*B);}
    };
    list.forEach(k=>wander(k,40));
    for(let it=0;it<4;it++)for(let z=0;z<list.length;z++){
      const k=it&1?list[list.length-1-z]:list[z], i=k%cols, j=(k/cols)|0;
      for(const [u,v] of [[i-1,j],[i+1,j],[i,j-1],[i,j+1]])
        if(u>=0&&v>=0&&u<cols&&v<rows&&cost[v*cols+u]<Infinity)tryAt(k,dx[v*cols+u],dy[v*cols+u]);
      for(let r=96;r>=1;r/=2)for(let t=0;t<2;t++)tryAt(k,dx[k]+Math.round((rnd()*2-1)*r),dy[k]+Math.round((rnd()*2-1)*r));
      wander(k,6);
    }
    return {B,cols,dx,dy};
  }

  // The model's picture as a fill (see renderSpot), or null where the photo has
  // nowhere left to borrow from
  function fillR(item,spots,idx,P,px){
    const n=FILL_N, N=n*n, C=fillCrop(item,spots,idx,P), out=fillShape(P).out, reach=P.rim*P.ws, fade=P.fade*P.ws, {x,y,w,h}=px.pic;
    const T=new Uint8ClampedArray(C.d), bad=new Uint8Array(N), alpha=new Float32Array(w*h);
    for(let p=0;p<N;p++)if(C.from[p]!==p||out[p]<reach)bad[p]=1;
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const p=(y+j)*n+x+i, q=j*w+i, k=out[p]/fade;
      if(k>=1||C.from[p]!==p)continue;
      alpha[q]=1-smooth(k);
      T[p*4]=px.data[q*4]; T[p*4+1]=px.data[q*4+1]; T[p*4+2]=px.data[q*4+2];
    }
    const b=borrowTexture(T,C.d,bad,n,px.pic,alpha);
    if(!b)return null;
    const offX=new Float32Array(w*h), offY=new Float32Array(w*h), corr=new Float32Array(w*h*3);
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const q=j*w+i, k=((j/b.B)|0)*b.cols+((i/b.B)|0), p=(y+j)*n+x+i, o=(Math.min(n-1,Math.max(0,y+j+b.dy[k]))*n+Math.min(n-1,Math.max(0,x+i+b.dx[k])))*4;
      offX[q]=b.dx[k]/P.ws; offY[q]=b.dy[k]/P.ws;
      for(let c=0;c<3;c++)corr[q*3+c]=T[p*4+c]-C.d[o+c];
    }
    return {uid:++healSeq,ws:P.ws,bx:P.x+x,by:P.y+y,bw:w,bh:h,alpha,off:null,offX,offY,corr,fine:3,
      srcRect:[P.x/P.ws,P.y/P.ws,(P.x+n)/P.ws,(P.y+n)/P.ws]};
  }
  // The same fill at half the size, for a preview smaller than the square was:
  // the differences are as fine as the picture, and skipping some would sparkle.
  // Three times at most, as a block is then down to two pixels
  function halfFill(R){
    const w=Math.ceil(R.bw/2), h=Math.ceil(R.bh/2), n=w*h;
    const o={uid:R.uid,ws:R.ws/2,bx:R.bx/2,by:R.by/2,bw:w,bh:h,alpha:new Float32Array(n),off:null,offX:new Float32Array(n),offY:new Float32Array(n),
      corr:new Float32Array(n*3),fine:R.fine-1,srcRect:R.srcRect};
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const q=y*w+x; let m=0;
      for(let j=0;j<2;j++)for(let i=0;i<2;i++){
        const X=x*2+i, Y=y*2+j; if(X>=R.bw||Y>=R.bh)continue;
        const p=Y*R.bw+X; m++;
        o.alpha[q]+=R.alpha[p]/4;
        for(let c=0;c<3;c++)o.corr[q*3+c]+=R.corr[p*3+c];
      }
      for(let c=0;c<3;c++)o.corr[q*3+c]/=m;
      o.offX[q]=R.offX[y*2*R.bw+x*2]; o.offY[q]=R.offY[y*2*R.bw+x*2];
    }
    return o;
  }

  // What a spot with ai set shows: the model's fill, null while it is being read
  // in, or nothing, when PatchMatch's is to stand in for it
  function fillResult(item,spots,idx,noStart){
    const sp=spots[idx], img=item.img, W=img.naturalWidth||img.width, H=img.naturalHeight||img.height;
    const pix=k=>item._fillPix&&item._fillPix.get(k);
    let P=fillPlan(sp,W,H), px=pix(P.key);
    if(!px&&!(sp.pic&&sp.pic.k===P.key)){
      if(!noStart)fillWant(item,sp,P.key);
      P=fillHas(sp,W,H);
      if(!P)return undefined;
      px=pix(P.key);
    }
    if(!px){
      if(!noStart)fillRead(item,sp.pic).catch(()=>{delete sp.pic;}).then(()=>onHealReady());
      return null;
    }
    if(!px.data)return null;
    if(px.none)return undefined;
    if(!sp.pic||sp.pic.k!==P.key)sp.pic=px.pic;
    // what it is painted on top of is part of it
    const x0=P.x/P.ws, y0=P.y/P.ws, s=FILL_N/P.ws, shown=item._spotShown;
    const under=sp.feather+'|'+spots.slice(0,idx).filter(o=>{const g=spotGeom(o,P.W,P.H);return g.x1>x0&&g.x0<x0+s&&g.y1>y0&&g.y0<y0+s;})
      .map(o=>o.id+':'+(shown.get(o.id)||0)+':'+(o.opacity==null?100:o.opacity)).join(',');
    if(!px.R||px.under!==under){
      if(noStart)return px.R||null;
      px.R=fillR(item,spots,idx,P,px); px.under=under;
      if(!px.R){px.none=true;return undefined;}
    }
    return px.R;
  }
  // The plan of the answer a spot has, where that isn't the one it asks for
  function fillHas(sp,W,H){
    if(!sp.pic)return null;
    const t=sp.pic.k.split('|')[1], f=sp.feather==null?40:sp.feather;
    const P=fillPlan(Object.assign({},sp,{ai:parseInt(t,10),feather:/s/.test(t)?Math.max(41,f):Math.min(40,f)}),W,H);
    return P.key===sp.pic.k?P:null;
  }
  // and back to asking for that one, or for none (keep: or still for the first)
  function fillBack(sp,keep){if(sp.pic)sp.ai=parseInt(sp.pic.k.split('|')[1],10);else if(!keep)delete sp.ai;}
  // not to be asked for again by itself: it failed, or was stopped
  function fillSkip(item,key){(item._fillBad||(item._fillBad=new Set())).add(key);}
  // Put it in line for the model, unless that would mean downloading it unasked,
  // or it has been tried
  function fillWant(item,sp,key){
    if(fills.jobs.has(key)||(item._fillBad&&item._fillBad.has(key)))return;
    fillLook();
    if(!fills.asked&&(!fills.here||fills.shy))return;
    const job={item,id:sp.id,key}, img=item.img;
    // the spot as it is now, unless it has been changed or taken away since
    job.now=()=>{
      const i0=queue.indexOf(item); if(i0<0||i0<queueIdx)return null;
      const spots=(i0===queueIdx?edits:item.edits||{}).heal||[], i=spots.findIndex(s=>s.id===job.id), s=spots[i];
      if(!s||!s.ai||s.mode!=='remove')return null;
      const P=fillPlan(s,img.naturalWidth||img.width,img.naturalHeight||img.height);
      return P.key===key?{spots,i,P}:null;
    };
    fillFree(job);
    fills.jobs.set(key,job);
    fillWork();
  }
  // Apply waits for a job's p: let it go on when the job is done, or stopped
  function fillFree(job){if(job.end)job.end();job.p=new Promise(r=>{job.end=r;});}
  const fillsOf=item=>[...fills.jobs.values()].filter(j=>j.item===item&&j.now());
  async function fillWork(){
    if(fills.busy)return;
    fills.busy=true;
    clearTimeout(fills.idle);
    await new Promise(r=>setTimeout(r,30));        // it is often asked for in the middle of drawing
    while(fills.jobs.size){
      const job=fills.jobs.values().next().value;
      let err=null;
      try{await fillJob(job);}catch(e){err=e;}
      fillMark(false);
      fills.text=''; fills.loading=false;
      let over=[job];
      if(err&&err.name!=='AbortError'){
        console.warn('AI fill:',err);
        const none=/^(engine|download|prepare)$/.test(err.stage||''), w=job.now(), had=!!(w&&w.spots[w.i].pic);
        // without the model the others in line can't be made either, and it isn't
        // downloaded again until someone asks
        if(none){over=[...fills.jobs.values()];if(!fills.here)fills.asked=false;}
        over.forEach(j=>{const v=j.now();fillSkip(j.item,j.key);if(v)fillBack(v.spots[v.i],true);});
        if(queue[queueIdx]===job.item)
          flash(none?aiErrText(err)
            :had?'The AI couldn\u2019t make another one \u2014 this one stays':'The AI couldn\u2019t fill this one \u2014 the quick fill stays',4000);
      }
      over.forEach(j=>{fills.jobs.delete(j.key);j.end();});
      onHealReady();
    }
    fills.busy=false;
    fillRest();
  }
  // Close its room, and a few hundred MB with it, once it has stood idle
  function fillRest(){
    clearTimeout(fills.idle);
    fills.idle=setTimeout(()=>{if(!fills.busy)aiRoomClose(ai.fill);},COARSE?45000:180000);
  }
  // Getting ready takes the model longer than a tap takes to outline, so it
  // starts with the tap. Not on a phone, which may not have room for both
  function fillWarm(){
    if(COARSE||!fills.here||fills.shy||fills.busy||ai.sess.fill||ai.loadP.fill)return;
    aiLoad(null,['fill'],'AI fill').catch(()=>{}).then(()=>{if(!fills.busy)fillRest();});
  }
  async function fillJob(job){
    const {item}=job;
    const say=t=>{
      if(t===fills.text)return;
      fills.text=t; fills.loading=/^Downloading/.test(t);
      fillMark(!fills.loading);
      if(currentTab==='heal')syncHealUI();
    };
    for(let go=0;;go++){
      if(!job.now())return;
      try{
        await aiLoad(p=>{
          say(p.text);
          // stopped before the download had begun
          if(!fills.asked&&!fills.here&&ai.cut.fill)ai.cut.fill.abort();
        },['fill'],'AI fill');
        fills.here=true;
        let w=job.now();
        // what it lies on top of has to be in first
        for(let k=0;k<12&&w&&w.spots.slice(0,w.i).some((s,i)=>!spotResult(item,w.spots,i));k++){await healSettled(item);w=job.now();}
        if(!w)return;
        say('Filling in\u2026');
        // a graphics chip that stops answering would leave Apply waiting for good
        let timer=0;
        const made=fillMake(item,w.spots,w.i,w.P), stuck=ai.fill.gpu&&new Promise((_,no)=>{timer=setTimeout(()=>no(new Error('No answer')),60000);});
        await fillRead(item,await(stuck?Promise.race([made,stuck]):made).finally(()=>clearTimeout(timer)));
        fills.shy=false;
        return;
      }catch(e){
        // the graphics chip let it down: once more without it
        if(go||!ai.fill.gpu||e.final||e.name==='AbortError'||/^(engine|download)$/.test(e.stage||''))throw e;
        console.warn('AI fill, now without the graphics chip:',e);
        aiRoomClose(ai.fill); ai.fill.noGpu=true;
      }
    }
  }

  // ══ AI SELECTIONS ════════════════════════════
  // What the Subject, Background, Sky, Object and Depth parts of a mask find,
  // and what a tap in Heal's Object tool removes. Each is worked out once per
  // photo and kept on its queue item, by what was asked for; an edit holds only
  // the question, so an undo, another photo of the batch or Apply to all simply
  // asks it again. Maps are on the lens maps' grid, about 768px, in the
  // original photo's own coordinates; masks snap them to the photo's edges
  // when they are drawn (see snapMask).
  let selSeq=0;
  const SEL_TEXT={
    subject:{busy:'Finding the subject\u2026',none:'Nothing stands out clearly in this photo. Add an Object part and tap what you want.'},
    sky:{busy:'Finding the sky\u2026',none:'No sky found in this photo. If there is some, pick it yourself with Object.'},
    object:{busy:'Outlining it\u2026',none:'Couldn\u2019t outline anything there. Try tapping nearer its middle.'},
    depth:{busy:'Measuring distances\u2026',none:''},
    fixed:{busy:'Looking at what you tapped\u2026',none:''},
  };
  // the question a mask part asks (Background is the same as Subject)
  function selKind(m){return m.type==='background'?'subject':m.type;}
  function selKey(m){
    const k=selKind(m), b=k!=='object'?k:m.u==null?null:objKey(m.u,m.v);
    return b&&selFixes(m)?b+'*'+(m.lv||0)+m.taps.map(t=>(t.on?'+':'-')+t.u.toFixed(4)+','+t.v.toFixed(4)+'*'+(t.lv||0)).join(''):b;
  }
  // parts added and taken out by tapping (see PUTTING A SELECTION RIGHT)
  function canFix(t){return isAiPart(t)&&t!=='depth';}
  function selFixes(m){return canFix(m.type)&&!!(m.taps&&m.taps.length);}
  function objKey(u,v){return 'o'+u.toFixed(4)+','+v.toFixed(4);}
  // Its answer, {state: busy, ready, none or failed, ...}; asked now if it
  // hasn't been
  function selFor(item,m){
    const key=item&&selKey(m);
    if(!key)return null;
    return (item._sel&&item._sel.get(key))||selAsk(item,key,m);
  }
  // What there is to draw: its answer or, while a tapped part is being looked
  // at, the selection as it was before that tap
  function selShown(item,m){
    let e=selFor(item,m);
    while(e&&e.state!=='ready'&&e.prev)e=e.prev;
    return e&&e.state==='ready'?e:null;
  }
  function selAsk(item,key,m){
    const map=item._sel||(item._sel=new Map()), kind=selFixes(m)?'fixed':selKind(m);
    const q={type:m.type,u:m.u,v:m.v,lv:m.lv||0,taps:(m.taps||[]).map(t=>Object.assign({},t))};
    const e={id:++selSeq,key,kind,state:'busy',text:SEL_TEXT[kind].busy,frac:0,err:'',p:null};
    map.set(key,e);
    // taps add up: the oldest outlines go, and are made again if an undo needs them
    const ed=queue[queueIdx]===item?edits:item.edits, used=new Set();
    ((ed&&ed.masks)||[]).forEach(m=>(m.components||[]).forEach(c=>{if(c.type==='object'||selFixes(c))used.add(selKey(c));}));
    const taps=[...map.values()].filter(o=>(o.kind==='object'||o.kind==='fixed')&&o.state!=='busy'&&!used.has(o.key));
    while(taps.length>7)map.delete(taps.shift().key);
    const say=(text,frac)=>{e.text=text;e.frac=frac;if(queue[queueIdx]===item)selSay(e);};
    const job={subject:selSubject,sky:selSky,depth:selDepth,object:selObject,fixed:selFixed}[kind];
    if(kind==='fixed')e.prev=selFor(item,Object.assign({},q,{taps:q.taps.slice(0,-1)}));
    e.p=Promise.resolve().then(()=>kind==='fixed'?job(item,say,q,e.prev):job(item,say,q.u,q.v))
      .then(r=>{if(r)Object.assign(e,r);e.state=r?'ready':'none';},
            err=>{e.state='failed';e.err=aiErrText(err);console.warn('AI selection:',err);})
      .then(()=>{e.p=null;if(queue[queueIdx]===item)selDone(e);return e;});
    return e;
  }
  // part of a mask that has nothing to show yet: still being worked out, or it
  // couldn't be, or nothing has been tapped
  function selWaiting(m){
    if(!isAiPart(m.type))return false;
    const e=selFor(queue[queueIdx],m);
    return !e||((e.state==='busy'||e.state==='failed')&&!selShown(queue[queueIdx],m));
  }
  // Every selection this photo's masks depend on, made before an export. One
  // that failed is given another go; gives the kind that still failed, or null
  function selSettled(item,masks){
    const need=[];
    let busy=false;
    (masks||[]).forEach(m=>{
      if(m.hidden||m.opacity===0||!maskIsEdited(m))return;
      normaliseMask(m).components.forEach(c=>{
        if(!isAiPart(c.type)||!selKey(c))return;
        let e=selFor(item,c);
        if(e.state==='failed'){item._sel.delete(e.key);e=selFor(item,c);}
        if(e.p)busy=true;
        need.push(Promise.resolve(e.p).then(()=>e));
      });
    });
    return {busy,done:Promise.all(need).then(a=>{const bad=a.find(e=>e.state==='failed');return bad?bad.kind:null;})};
  }

  // ── Getting ready ──
  // the grid the maps are on: the lens maps', whether or not those are made yet
  function selGrid(item){
    if(item._lens)return item._lens;
    const img=item.img, [mw,mh]=aiDims(img.naturalWidth||img.width,img.naturalHeight||img.height,768,1,false);
    return {mw,mh,depthF:null};
  }
  // from, to: the stretch of the progress bar this takes
  function selLens(item,say,from,to){
    if(item._lens&&item._lens.ready)return Promise.resolve(item._lens);
    return lensEnsure(item,p=>say(p.text,from+(to-from)*(p.frac||0)));
  }
  async function selSam(item,say,from,to){
    if(!item._sam){
      await aiLoad(p=>say(p.text,from+(to-from)*0.6*(p.frac||0)),['samEnc','samDec'],'the outlining model');
      say('Studying the photo\u2026',from+(to-from)*0.65);
      await samEncode(item);
    }else if(!ai.sess.samDec)await aiLoad(null,['samEnc','samDec'],'the outlining model');
  }
  // the photo on the maps' grid, as RGBA
  function selPhoto(item,mw,mh){
    const g=newCanvas(mw,mh).getContext('2d',RF);
    g.imageSmoothingQuality='high'; g.drawImage(item.img,0,0,mw,mh);
    return g.getImageData(0,0,mw,mh).data;
  }
  function selBytes(m,n){const o=new Uint8Array(n);for(let p=0;p<n;p++)o[p]=Math.max(0,Math.min(255,m[p]*255+0.5));return o;}
  // the separate pieces of a 0/1 map, each as a list of its pixels
  function selPieces(m,w,h){
    const n=w*h, seen=new Uint8Array(n), q=new Int32Array(n), out=[];
    for(let s=0;s<n;s++){
      if(!m[s]||seen[s])continue;
      let qh=0, qt=0; q[qt++]=s; seen[s]=1;
      while(qh<qt){
        const p=q[qh++], x=p%w;
        if(x>0&&m[p-1]&&!seen[p-1]){seen[p-1]=1;q[qt++]=p-1;}
        if(x<w-1&&m[p+1]&&!seen[p+1]){seen[p+1]=1;q[qt++]=p+1;}
        if(p>=w&&m[p-w]&&!seen[p-w]){seen[p-w]=1;q[qt++]=p-w;}
        if(p<n-w&&m[p+w]&&!seen[p+w]){seen[p+w]=1;q[qt++]=p+w;}
      }
      out.push(q.slice(0,qt));
    }
    return out;
  }
  // how far inside a 0/1 map each pixel is (the photo's edge counts as outside)
  function selInside(m,w,h){
    const d=new Float32Array(w*h), D=1.414;
    for(let y=0,p=0;y<h;y++)for(let x=0;x<w;x++,p++){
      if(!m[p])continue;
      const up=y>0, l=x>0, r=x<w-1;
      d[p]=Math.min((l?d[p-1]:0)+1,(up?d[p-w]:0)+1,(up&&l?d[p-w-1]:0)+D,(up&&r?d[p-w+1]:0)+D);
    }
    for(let y=h-1,p=w*h-1;y>=0;y--)for(let x=w-1;x>=0;x--,p--){
      if(!m[p])continue;
      const dn=y<h-1, l=x>0, r=x<w-1;
      d[p]=Math.min(d[p],(r?d[p+1]:0)+1,(dn?d[p+w]:0)+1,(dn&&r?d[p+w+1]:0)+D,(dn&&l?d[p+w-1]:0)+D);
    }
    return d;
  }
  // up to max points well inside a 0/1 map and apart from each other, [u,v]:
  // where a point says most clearly which thing is meant
  function selPoints(m,w,h,max){
    const d=selInside(m,w,h), L=Math.max(w,h), out=[];
    while(out.length<max){
      let b=0, bp=-1;
      for(let p=0;p<w*h;p++)if(d[p]>b){b=d[p];bp=p;}
      if(bp<0||b<Math.max(2,L*0.004))break;
      const x0=bp%w, y0=(bp/w)|0, R=Math.max(b*1.5,L*0.14);
      out.push([(x0+0.5)/w,(y0+0.5)/h]);
      for(let y=Math.max(0,Math.floor(y0-R));y<=Math.min(h-1,y0+R);y++)for(let x=Math.max(0,Math.floor(x0-R));x<=Math.min(w-1,x0+R);x++)
        if((x-x0)*(x-x0)+(y-y0)*(y-y0)<R*R)d[y*w+x]=0;
    }
    return out;
  }
  // Where the outline model wavers over a stretch of the photo, rather than
  // along an edge, its map comes out as a faint checkerboard. Such a stretch
  // is settled one way or the other, by which way it leans on the whole
  function selSettle(m,w,h){
    const n=w*h, L=Math.max(w,h), r=Math.max(3,Math.round(L*0.01));
    const u=new Float32Array(n), t=new Float32Array(n), U=new Float32Array(n), B=new Float32Array(n);
    for(let p=0;p<n;p++)u[p]=m[p]>0.06&&m[p]<0.94?1:0;
    boxBlurLuma(u,t,U,w,h,r);
    boxBlurLuma(m,t,u,w,h,r); boxBlurLuma(u,t,B,w,h,r);
    for(let p=0;p<n;p++){
      const k=smooth((U[p]-0.3)/0.3);
      if(k>0)m[p]+=(smooth((B[p]-0.38)/0.24)-m[p])*k;
    }
    return m;
  }
  function selOverlap(a,b,n){
    let i=0, u=0;
    for(let p=0;p<n;p++){const x=a[p]>0.5, y=b[p]>0.5;if(x&&y)i++;if(x||y)u++;}
    return u?i/u:0;
  }

  // ── Object: the thing at a point ──
  // The outline model offers three readings of a point (a part, the thing, the
  // thing and what it touches) with a score for each. To that is added how
  // steady an outline is (the share of it that stays whichever way the model's
  // doubts fall) and, where depth is known, how much of it stands in front of
  // what is outside it, as a whole thing does and a part of one doesn't.
  function selFacts(c,G){
    const {mw:w,mh:h,depthF:D}=G, m=c.m, r=Math.max(2,Math.round(Math.max(w,h)*0.012));
    let hi=0, lo=0, edge=0, front=0, behind=0;
    for(let y=0,p=0;y<h;y++)for(let x=0;x<w;x++,p++){
      const v=m[p];
      if(v>0.05)lo++; if(v>0.95)hi++;
      if(v<=0.5||x===0||y===0||x===w-1||y===h-1)continue;
      const dx=(m[p+1]<=0.5?1:0)-(m[p-1]<=0.5?1:0), dy=(m[p+w]<=0.5?1:0)-(m[p-w]<=0.5?1:0);
      if(!D||(!dx&&!dy))continue;
      const at=s=>D[Math.max(0,Math.min(h-1,y+dy*r*s))*w+Math.max(0,Math.min(w-1,x+dx*r*s))], df=at(-1)-at(1);
      edge++; if(df>0.03)front++; else if(df<-0.05)behind++;
    }
    c.steady=lo?hi/lo:0; c.sides=selSides(m,w,h);
    c.rim=((c.sides[0]+c.sides[2])*w+(c.sides[1]+c.sides[3])*h)/(2*(w+h));
    c.front=edge?front/edge:0.6; c.behind=edge?behind/edge:0;
    c.q=Math.min(1,c.score)*c.steady;
    c.rank=c.q*(0.55+0.45*Math.min(1,c.front+c.behind*0.6))+0.025*Math.log10(1+c.area*1000);
    return c;
  }
  // everything a point could mean, the likeliest first
  async function selThings(item,G,u,v){
    const S=item._sam, {mw,mh}=G, n=mw*mh;
    const all=(await samDecode(G,S,[u,v],[1])).map(c=>selFacts(c,G));
    // The largest is often the whole of it with a piece the model wavers on (a
    // girl whose hair it can't decide about): a second point there settles it
    const big=all.filter(c=>c.score>0.55&&c.area<0.75&&c.area>0.001).sort((a,b)=>b.area-a.area)[0];
    if(big&&big.steady<0.88&&big.steady>=0.2){
      const un=new Uint8Array(n);
      let sure=0;
      for(let p=0;p<n;p++){if(big.m[p]>0.08&&big.m[p]<0.92)un[p]=1;if(big.m[p]>0.9)sure++;}
      const q=selPoints(un,mw,mh,1)[0];
      if(q)for(const c of await samDecode(G,S,[u,v,q[0],q[1]],[1,1])){
        let kept=0;
        for(let p=0;p<n;p++)if(big.m[p]>0.9&&c.m[p]>0.5)kept++;
        if(kept<sure*0.8)continue;
        selFacts(c,G); c.rank*=0.95; all.push(c);
      }
    }
    const list=[];
    all.filter(c=>c.q>=0.5&&c.area>=0.0003&&c.area<=0.92).sort((a,b)=>b.q-a.q)
      .forEach(c=>{if(!list.some(o=>selOverlap(o.m,c.m,n)>0.85))list.push(c);});
    list.sort((a,b)=>b.rank-a.rank);
    // as good as the best, and more of it: the whole rather than a part
    const near=list.filter(c=>c.rank>=list[0].rank*0.96).sort((a,b)=>b.area-a.area)[0];
    return near?[near].concat(list.filter(c=>c!==near)):list;
  }
  async function selObject(item,say,u,v){
    await selSam(item,say,0,0.9);
    say(SEL_TEXT.object.busy,0.95);
    const G=selGrid(item), {mw,mh}=G, n=mw*mh, list=await selThings(item,G,u,v);
    if(!list.length)return null;
    list.slice(0,4).forEach(c=>{selSettle(c.m,mw,mh);if(G.depthF){const z=maskMedianDepth(c.m,G.depthF,n);if(z!=null)maskFillHoles(c.m,mw,mh,G.depthF,z);}});
    // tapping it again goes round its other sizes, in order
    const sizes=list.slice(0,4).sort((a,b)=>a.area-b.area);
    return {mw,mh,maps:sizes.map(c=>({m:selBytes(c.m,n),area:c.area})),first:sizes.indexOf(list[0])};
  }

  // ── PUTTING A SELECTION RIGHT ──
  // A tap adds what is there to a selection, or takes it out. The outline model
  // says what the point belongs to: a hand, rather than the hand with the calf
  // it lies on. Where that isn't the part that was meant, tapping it again goes
  // round its other sizes, as it does for an Object. Each tap works on what the
  // ones before it left, and only its own part is new work.
  async function selFixed(item,say,q,prev){
    if(prev.p)await prev.p;
    if(prev.state==='failed'){item._sel.delete(prev.key);throw new Error(prev.err||'no selection');}
    await selSam(item,say,0,0.9);
    say(SEL_TEXT.fixed.busy,0.95);
    const G=selGrid(item), {mw,mh}=G, n=mw*mh, t=q.taps[q.taps.length-1];
    // nothing found before (no clear subject): start from nothing
    const at=prev.state==='ready'?prev.maps[prev.maps.length>1?(((prev.first+q.lv)%prev.maps.length)+prev.maps.length)%prev.maps.length:0].m:new Uint8Array(n);
    const out={mw,mh,maps:[{m:at}],first:0,inn:prev.inn,out:prev.out,zone:prev.zone,missed:''};
    const list=await selParts(item,G,at,prev.id,t);
    if(!list.length){out.missed=list.why;return out;}
    const sizes=list.slice().sort((a,b)=>a.area-b.area), k=sizes.length, S=sizes[(((sizes.indexOf(list[0])+(t.lv||0))%k)+k)%k].m;
    out.maps=[{m:t.on?selJoin(at,S,mw,mh):selCut(at,S,mw,mh)}];
    return out;
  }
  // What a tapped point could mean for a selection: the parts to add, or to take
  // out, likeliest first. The model is asked about the point alone, and about
  // the point with the selection (or as what isn't part of it); of each answer
  // only the piece the tap is on counts, where it would change something. A tap
  // right beside the selection is after a bit that was missed, so a big piece
  // is unlikely there; one further off may well be another whole thing.
  async function selParts(item,G,at,was,t){
    const keep=item._parts||(item._parts=new Map()), key=was+(t.on?'+':'-')+objKey(t.u,t.v), hit=keep.get(key);
    if(hit)return hit;
    const {mw:w,mh:h}=G, n=w*h, L=Math.max(w,h), S=item._sam, sel=new Uint8Array(n), r=[];
    let ns=0;
    for(let p=0;p<n;p++)if(at[p]>127){sel[p]=1;ns++;}
    const px=Math.min(w-1,(t.u*w)|0), py=Math.min(h-1,(t.v*h)|0), free=p=>t.on?!sel[p]:!!sel[p];
    // the nearest place to (px,py) that passes, within R
    const near=(ok,R)=>{
      let best=-1, bd=R*R+1;
      for(let y=Math.max(0,py-R);y<=Math.min(h-1,py+R);y++)for(let x=Math.max(0,px-R);x<=Math.min(w-1,px+R);x++){
        const d=(x-px)*(x-px)+(y-py)*(y-py); if(d<bd&&ok(y*w+x)){bd=d;best=y*w+x;}}
      return {p:best,d:best<0?R:Math.sqrt(bd)};
    };
    const done=why=>{r.why=why;keep.set(key,r);if(keep.size>4)keep.delete(keep.keys().next().value);return r;};
    if(near(free,Math.round(L*0.012)).p<0)return done(t.on?'That part is selected already':'That part isn\u2019t selected');
    const far=t.on&&ns?smooth((near(p=>!!sel[p],Math.round(L*0.1)).d/L-0.02)/0.08):1, room=t.on?0.2+1.3*far:0.6;
    const all=(await samDecode(G,S,[t.u,t.v],[1])).map(c=>({c:selFacts(c,G),alone:true}));
    const ins=ns?selPoints(sel,w,h,5).filter(q=>Math.hypot(q[0]*w-px,q[1]*h-py)>L*0.06).slice(0,3):[];
    if(ins.length)(await samDecode(G,S,[t.u,t.v].concat(ins.flat()),[t.on?1:0].concat(ins.map(()=>1)))).forEach(c=>all.push({c,alone:false}));
    const stack=new Int32Array(n);
    // the connected stretch around p where v passes lim and there is something to change
    const flood=(v,s,lim)=>{
      const on=new Uint8Array(n); let k=0, c=0;
      const go=p=>{if(!on[p]&&free(p)&&v(p)>lim){on[p]=1;stack[k++]=p;c++;}};
      go(s);
      while(k){const p=stack[--k], x=p%w; if(x>0)go(p-1); if(x<w-1)go(p+1); if(p>=w)go(p-w); if(p<n-w)go(p+w);}
      return {on,c};
    };
    for(const {c,alone} of all){
      if(c.score<0.5)continue;
      const v=!t.on&&!alone?p=>1-c.m[p]:p=>c.m[p], s=near(p=>free(p)&&v(p)>0.5,Math.round(L*0.012)).p;
      if(s<0)continue;
      const part=flood(v,s,0.5), wide=flood(v,s,0.05);
      if(part.c<Math.max(12,n*0.0001)||(!t.on&&part.c>ns*0.92))continue;
      let sure=0;
      for(let p=0;p<n;p++)if(part.on[p]&&v(p)>0.95)sure++;
      const steady=sure/wide.c, size=part.c/Math.max(ns,n*0.02);
      if(steady<0.25)continue;
      const stands=alone&&ns?1-far*0.45*(1-Math.min(1,c.front+c.behind*0.6)):1;
      r.push({v,on:part.on,area:part.c,worth:Math.min(1,c.score)*steady*stands/(1+(size/room)*(size/room))});
    }
    r.sort((a,b)=>b.worth-a.worth);
    for(let i=0;i<r.length;i++)for(let j=r.length-1;j>i;j--)if(selOverlap(r[i].on,r[j].on,n)>0.85)r.splice(j,1);
    r.splice(4);
    r.forEach(c=>{
      // its soft edge comes along, the model's faint doubts elsewhere don't
      const b=Float32Array.from(c.on), g=new Float32Array(n), m=new Float32Array(n);
      morph(b,g,w,h,2,true);
      for(let p=0;p<n;p++)if(g[p]>0.5)m[p]=c.v(p);
      selSettle(m,w,h);
      if(G.depthF){const z=maskMedianDepth(m,G.depthF,n);if(z!=null)maskFillHoles(m,w,h,G.depthF,z);}
      c.m=selBytes(m,n); c.v=c.on=null;
    });
    return done('Couldn\u2019t tell what that is \u2014 try nearer its middle');
  }
  // Two outlines drawn apart rarely meet exactly: the hairline left between a
  // wrist and its sleeve is closed, and nothing else
  function selJoin(a,s,w,h){
    const n=w*h, o=new Uint8Array(n), r=Math.max(2,Math.round(Math.max(w,h)*0.007)), F=()=>new Float32Array(n);
    const u=F(), nw=F(), old=F(), x=F(), shut=F();
    for(let p=0;p<n;p++){o[p]=Math.max(a[p],s[p]);u[p]=o[p]>127?1:0;old[p]=a[p]>127?1:0;nw[p]=s[p]>127&&!old[p]?1:0;}
    morph(u,x,w,h,r,true); morph(x,shut,w,h,r,false);
    morph(nw,x,w,h,r+1,true); morph(old,u,w,h,r+1,true);
    for(let p=0;p<n;p++)if(o[p]<128&&shut[p]>0.5&&x[p]>0.5&&u[p]>0.5)o[p]=255;
    return o;
  }
  // and the thread left along the edge of a part taken out goes with it
  function selCut(a,s,w,h){
    const n=w*h, o=new Uint8Array(n), r=Math.max(1,Math.round(Math.max(w,h)*0.004)), F=()=>new Float32Array(n);
    const rem=F(), cut=F(), x=F(), y=F();
    for(let p=0;p<n;p++){o[p]=Math.min(a[p],255-s[p]);rem[p]=o[p]>127?1:0;cut[p]=s[p]>127&&a[p]>127?1:0;}
    morph(rem,x,w,h,r,false); morph(x,y,w,h,r+1,true);          // what is solid
    morph(cut,x,w,h,r*3,true);                                   // what is beside the cut
    for(let p=0;p<n;p++)if(x[p]>0.5&&y[p]<0.5)o[p]=0;
    return o;
  }

  // ── Subject ──
  // People first: MODNet's matte, which follows hair. It is trained on people
  // and sometimes marks scraps of a photo without any, so it must be made of
  // a few solid pieces, or the outline model must agree with it. Otherwise
  // the outline model is asked about the places that stand out: nearer than
  // the rest of their own row (the ground is as near all along one; a thing
  // standing on it isn't), a different colour from what is around them,
  // crisper, nearer the middle. The best of its answers is the subject, if it
  // is good enough.
  async function selSubject(item,say){
    const A=await selLens(item,say,0,0.55);
    await selSam(item,say,0.55,0.9);
    say(SEL_TEXT.subject.busy,0.92);
    const {mw:w,mh:h}=A, n=w*h;
    if(A.subjectFound){
      const b=new Uint8Array(n);
      let all=0, solid=0;
      for(let p=0;p<n;p++)if(A.matteF[p]>0.5){b[p]=1;all++;}
      selPieces(b,w,h).forEach(px=>{if(px.length>n*0.012)solid+=px.length;});
      let ok=all>n*0.02&&solid>all*0.85;
      if(!ok){
        const pts=selPoints(b,w,h,3);
        ok=pts.length>0&&(await samDecode(A,item._sam,pts.flat(),pts.map(()=>1))).some(c=>selOverlap(c.m,A.matteF,n)>0.55);
      }
      if(ok)return {mw:w,mh:h,maps:[{m:selBytes(A.matteF,n)}],first:0,inn:0.006,out:0.006};
    }
    const S=selStandsOut(item,A), got=[];
    for(const q of S.pts)for(const c of await selThings(item,A,q[0],q[1])){
      // not the ground (or a floor, or water): all along the bottom and up both sides
      const [,rs,bs,ls]=c.sides;
      if(c.area>0.8||c.area<0.002||(bs>0.85&&rs>0.15&&ls>0.15)||got.some(o=>selOverlap(o.m,c.m,n)>0.8))continue;
      // how much of what stands out is in it, and how little outside
      let inn=0, ic=0, out=0, oc=0;
      for(let y=0,i=0;y<S.h;y++)for(let x=0;x<S.w;x++,i++){
        const p=Math.min(h-1,y*S.f+(S.f>>1))*w+Math.min(w-1,x*S.f+(S.f>>1));
        if(c.m[p]>0.5){inn+=S.map[i];ic++;}else{out+=S.map[i];oc++;}
      }
      const mi=ic?inn/ic:0, mo=oc?out/oc:0;
      c.worth=c.q*(0.15+0.85*c.front)*Math.pow(mi,0.8)*(0.4+0.6*inn/(inn+out||1))*Math.min(1,Math.pow(c.area/0.05,0.3))*
        (1-Math.min(0.7,Math.max(0,c.rim-0.25)*1.2))*(mi>mo*1.25?1:0.5);
      got.push(c);
    }
    got.sort((a,b)=>b.worth-a.worth);
    let best=got[0];
    if(!best||best.worth<(best.rim<0.2?0.085:0.1))return null;
    // the whole of it, when something nearly as good holds all of this: the
    // girl rather than her sleeve, the flower rather than a few petals
    for(const c of got){
      if(c.worth<got[0].worth*(c.area>best.area*5?0.6:0.78)||c.area<best.area*1.3)continue;
      let inn=0, all=0;
      for(let p=0;p<n;p++)if(best.m[p]>0.5){all++;if(c.m[p]>0.5)inn++;}
      if(inn>all*0.85)best=c;
    }
    const z=maskMedianDepth(selSettle(best.m,w,h),A.depthF,n);
    if(z!=null)maskFillHoles(best.m,w,h,A.depthF,z);
    return {mw:w,mh:h,maps:[{m:selBytes(best.m,n)}],first:0};
  }
  // How much of each side of the photo a mask runs along: top, right, bottom,
  // left (a little way in: the outline model often stops short of the edge)
  function selSides(m,w,h){
    const i=Math.max(2,Math.round(Math.max(w,h)*0.015)), s=[0,0,0,0];
    for(let x=0;x<w;x++){if(m[i*w+x]>0.5)s[0]+=1/w;if(m[(h-1-i)*w+x]>0.5)s[2]+=1/w;}
    for(let y=0;y<h;y++){if(m[y*w+w-1-i]>0.5)s[1]+=1/h;if(m[y*w+i]>0.5)s[3]+=1/h;}
    return s;
  }
  // the map of what stands out, at a sixth of the maps' size, and its peaks
  function selStandsOut(item,A){
    const {mw,mh,depthF:D}=A, f=6, w=Math.ceil(mw/f), h=Math.ceil(mh/f), n=w*h, d=selPhoto(item,mw,mh), LN=Math.max(w,h);
    const mk=()=>new Float32Array(n), t=mk(), cnt=mk(), z=mk(), r=mk(), g=mk(), b=mk(), e=mk();
    const Y=new Float32Array(mw*mh);
    for(let p=0,i=0;p<mw*mh;p++,i+=4)Y[p]=0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2];
    for(let y=0,p=0;y<mh;y++)for(let x=0;x<mw;x++,p++){
      const q=((y/f)|0)*w+((x/f)|0), i=p*4;
      cnt[q]++; z[q]+=D[p]; r[q]+=d[i]; g[q]+=d[i+1]; b[q]+=d[i+2];
      if(x<mw-1&&y<mh-1)e[q]+=Math.abs(Y[p+1]-Y[p])+Math.abs(Y[p+mw]-Y[p]);
    }
    for(let q=0;q<n;q++){const k=1/cnt[q];z[q]*=k;r[q]*=k;g[q]*=k;b[q]*=k;e[q]*=k;}
    const blur=(a,R)=>{const o=mk(), o2=mk();boxBlurLuma(a,t,o,w,h,R);boxBlurLuma(o,t,o2,w,h,R);return o2;};
    const r1=Math.max(1,Math.round(w*0.015)), r2=Math.max(3,Math.round(LN*0.12));
    const near=[r,g,b].map(a=>blur(a,r1)), wide=[r,g,b].map(a=>blur(a,r2)), crisp=blur(e,r1+1), odd=mk();
    for(let q=0;q<n;q++)odd[q]=Math.hypot(near[0][q]-wide[0][q],near[1][q]-wide[1][q],near[2][q]-wide[2][q]);
    const top=a=>{const s=Array.from(a).sort((x,y)=>x-y);return Math.max(1e-6,s[Math.floor(n*0.98)]);}, co=top(odd), cc=top(crisp);
    let map=mk();
    for(let y=0;y<h;y++){
      const row=Array.from(z.subarray(y*w,(y+1)*w)).sort((a,b)=>a-b)[Math.floor(w*0.35)];
      for(let x=0;x<w;x++){
        const q=y*w+x, u=(x+0.5)/w-0.5, v=(y+0.5)/h-0.5;
        map[q]=(0.5*Math.min(1,Math.max(0,z[q]-row)/0.45)+0.3*Math.min(1,odd[q]/co)+0.2*Math.min(1,crisp[q]/cc))*(1-1.1*(u*u+v*v));
      }
    }
    map=blur(map,r1);
    const a=Float32Array.from(map), pts=[], R=LN*0.12;
    let best=0;
    while(pts.length<5){
      let m=0, mp=-1;
      for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++)if(a[y*w+x]>m){m=a[y*w+x];mp=y*w+x;}
      if(mp<0||m<best*0.4)break;
      best=best||m;
      const x0=mp%w, y0=(mp/w)|0;
      pts.push([(x0+0.5)/w,(y0+0.5)/h]);
      for(let y=0,q=0;y<h;y++)for(let x=0;x<w;x++,q++)if((x-x0)*(x-x0)+(y-y0)*(y-y0)<R*R)a[q]=0;
    }
    return {map,w,h,f,pts};
  }

  // ── Sky ──
  // The depth model puts open sky, and hardly anything else, at exactly no
  // depth. Of the places it does, those the wrong colour (leaves and earth far
  // out of focus) are dropped, and small dark ones that don't reach the top.
  // From points inside what is left the outline model draws the sky's edge; it
  // is trusted where it agrees with depth and colour, and can carry on into
  // cloud or haze the depth model took for land. Last come the bits of sky
  // that show through leaves. If all that is too little, there is no sky.
  async function selSky(item,say){
    const A=await selLens(item,say,0,0.55);
    const {mw:w,mh:h,depthF:D,noneF:Z}=A, n=w*h, L=Math.max(w,h), d=selPhoto(item,w,h);
    const open=new Uint8Array(n), seed=new Uint8Array(n);
    for(let p=0,i=0;p<n;p++,i+=4)if(Z[p]>178&&!(d[i+1]>d[i+2]*1.06+3&&d[i+1]>d[i]*1.04+2))open[p]=1;
    let any=0;
    selPieces(open,w,h).forEach(px=>{
      if(px.length<12)return;
      let r=0, g=0, b=0, top=0;
      for(const p of px){r+=d[p*4];g+=d[p*4+1];b+=d[p*4+2];if(p<w*3)top++;}
      r/=px.length; g/=px.length; b/=px.length;
      const Y=0.2126*r+0.7152*g+0.0722*b, cool=b>=g-3;
      if((Y>=(cool?110:150)&&b>=g*0.6)||(top&&px.length>=n*0.04&&(cool||r>g*1.45))){any+=px.length;for(const p of px)seed[p]=1;}
    });
    if(any<n*0.002)return null;
    // how far each pixel is from the sky's own colour thereabouts
    let far=selSkyField(seed,d,w,h);
    const sky=new Uint8Array(n);
    for(let p=0;p<n;p++)if(seed[p]&&far[p]<60)sky[p]=1;
    await selSam(item,say,0.55,0.9);
    say(SEL_TEXT.sky.busy,0.92);
    const pts=selPoints(sky,w,h,4);
    let best=null, known=0;
    for(let p=0;p<n;p++)known+=sky[p];
    for(const set of pts.length>1?[[pts[0]],pts]:pts.length?[pts]:[])
      for(const c of await samDecode(A,item._sam,set.flat(),set.map(()=>1))){
        let inn=0, agree=0, away=0, hit=0;
        for(let p=0;p<n;p++){if(c.m[p]<=0.5)continue;inn++;if(sky[p])hit++;if(far[p]<45)agree++;if(D[p]<0.35)away++;}
        if(c.score<0.85||hit<known*0.3||agree<inn*0.9||away<inn*0.85)continue;
        // one that depth agrees with nearly to the pixel beats a larger one
        const v=(hit/(known+inn-hit)>0.85?n:0)+agree-4*(inn-agree);
        if(!best||v>best.v)best={v,m:c.m};
      }
    if(best){selSettle(best.m,w,h);for(let p=0;p<n;p++)if(best.m[p]>0.5&&far[p]<60)sky[p]=1;}
    // both models tend to miss the last rows at the photo's edge
    {
      const R=Math.max(2,Math.round(L*0.02));
      const run=(p0,step)=>{
        let k=0; while(k<=R&&!sky[p0+k*step])k++;
        if(!k||k>R)return;
        for(let j=0;j<k;j++)if(far[p0+j*step]>45)return;
        for(let j=0;j<k;j++)sky[p0+j*step]=1;
      };
      for(let x=0;x<w;x++){run(x,w);run((h-1)*w+x,-w);}
      for(let y=0;y<h;y++){run(y*w,1);run(y*w+w-1,-1);}
    }
    // Sky through leaves: small, its colour, inside something nearer, and with
    // things quite unlike it all round (so not a pale salt flat below it)
    const zone=new Float32Array(n);
    {
      far=selSkyField(sky,d,w,h);
      const s=Float32Array.from(sky), near=new Float32Array(n), t=new Float32Array(n), gap=new Uint8Array(n);
      morph(s,near,w,h,Math.round(L*0.12),true);
      const un=new Float32Array(n), cn=new Float32Array(n), us=new Float32Array(n), cs=new Float32Array(n);
      for(let p=0;p<n;p++){
        if(sky[p])continue;
        if(far[p]<32){if(near[p]&&D[p]>0.1)gap[p]=1;}
        else{un[p]=Math.min(160,far[p]);cn[p]=1;}
      }
      const r=Math.max(3,Math.round(L*0.016));
      boxBlurLuma(un,t,us,w,h,r); boxBlurLuma(cn,t,cs,w,h,r);
      const z=new Float32Array(n);
      selPieces(gap,w,h).forEach(px=>{
        if(px.length>n*0.004)return;
        let q=0; for(const p of px)if(cs[p]>0.12&&us[p]>65*cs[p])q++;
        if(q>=px.length*0.6)for(const p of px){sky[p]=1;z[p]=1;}
      });
      morph(z,zone,w,h,Math.round(L*0.015),true);
    }
    // enough of it to be worth selecting: a fair share, or a clear piece at the top
    let all=0, piece=0;
    for(let p=0;p<n;p++)all+=sky[p];
    selPieces(sky,w,h).forEach(px=>{let top=0;for(const p of px)if(p<w*3)top++;if(top>w*0.06)piece=Math.max(piece,px.length);});
    if(all<n*0.03&&piece<n*0.01)return null;
    const m=new Uint8Array(n), zn=new Uint8Array(n);
    let leafy=false;
    for(let p=0;p<n;p++){m[p]=sky[p]?255:0;if(zone[p]){zn[p]=255;leafy=true;}}
    return {mw:w,mh:h,maps:[{m}],first:0,zone:leafy?zn:null,inn:0.008,out:0.015};
  }
  // The known sky's colour spread smoothly over the whole photo, and how far
  // each pixel is from it (see skyFar)
  function selSkyField(sky,d,w,h){
    const f=4, w2=Math.ceil(w/f), h2=Math.ceil(h/f), n2=w2*h2, cnt=new Float32Array(n2), v=new Float32Array(n2*3);
    for(let y=0,p=0;y<h;y++)for(let x=0;x<w;x++,p++){
      if(!sky[p])continue;
      const q=(y>>2)*w2+(x>>2);
      cnt[q]++; v[q*3]+=d[p*4]; v[q*3+1]+=d[p*4+1]; v[q*3+2]+=d[p*4+2];
    }
    const known=new Float32Array(n2);
    for(let q=0;q<n2;q++){
      const ok=cnt[q]>f*f*0.3, k=ok?1/cnt[q]:0;
      known[q]=ok?1:0; v[q*3]*=k; v[q*3+1]*=k; v[q*3+2]*=k;
    }
    const F=membraneFill(w2,h2,known,v,new Uint8Array(n2).fill(1));
    // clouds are detail; the sky's own colour changes slowly
    const a=new Float32Array(n2), t=new Float32Array(n2), o=new Float32Array(n2), r=Math.max(2,Math.round(Math.max(w2,h2)*0.05)), c=[];
    for(let k=0;k<3;k++){
      for(let q=0;q<n2;q++)a[q]=F[q*3+k];
      boxBlurLuma(a,t,o,w2,h2,r); boxBlurLuma(o,t,a,w2,h2,r);
      c.push(Float32Array.from(a));
    }
    const far=new Float32Array(w*h);
    for(let y=0,p=0;y<h;y++)for(let x=0;x<w;x++,p++){const q=(y>>2)*w2+(x>>2), i=p*4;far[p]=skyFar(d[i],d[i+1],d[i+2],c[0][q],c[1][q],c[2][q]);}
    return far;
  }

  // ── Depth ──
  // Where something near stands against something far the depth map slides
  // from one to the other over a few pixels, through every distance between,
  // and a range in the middle would draw a thin line round it. Each of those
  // pixels takes the side it is closer to.
  async function selDepth(item,say){
    const A=await selLens(item,say,0,1), {mw:w,mh:h,depthF:D}=A, n=w*h;
    const lo=new Float32Array(n), hi=new Float32Array(n), m=new Uint8Array(n), r=Math.max(1,Math.round(w*0.006));
    morph(D,lo,w,h,r,false); morph(D,hi,w,h,r,true);
    for(let p=0;p<n;p++){const z=hi[p]-lo[p]>0.1?(D[p]-lo[p]<hi[p]-D[p]?lo[p]:hi[p]):D[p];m[p]=z*255+0.5;}
    return {mw:w,mh:h,maps:[{m}],first:0,inn:0.008,out:0.008};
  }

  // ── A part's map, ready to place ──
  // Two small canvases in the developed photo's coordinates (through the
  // perspective warp when it is on). rgb: the mask in red; in green what it is
  // sure of, 255 in and 0 out, for snapMask to learn from; in blue where
  // leaves break the sky up. a: the mask as plain alpha, for quick drawing.
  function selMap(item,m,e){
    const o=orientNow(), depth=m.type==='depth', inv=m.type==='background', size=e.maps.length;
    const at=(((e.first+(m.lv||0))%size)+size)%size;
    const near=Math.min(m.near,m.far), far=Math.max(m.near,m.far), soft=Math.max(1,m.soft);
    const key=[e.id,at,inv?1:0,depth?[near,far,soft]:'',geoSig(edits,o)].join('|');
    const keep=e.drawn||(e.drawn=new Map()), hit=keep.get(key);
    if(hit)return hit;
    const {mw:w,mh:h}=e, n=w*h, src=e.maps[at].m, v=new Float32Array(n), a=new Float32Array(n), b=new Float32Array(n), x=new Float32Array(n);
    for(let p=0;p<n;p++){
      let t=src[p]/255;
      // 0 is the nearest thing in the photo and 100 the farthest
      if(depth){const z=(1-t)*100;t=z<near?smooth(1-(near-z)/soft):z>far?smooth(1-(z-far)/soft):1;}
      v[p]=inv?1-t:t;
      a[p]=v[p]>0.9?1:0; b[p]=v[p]>0.1?1:0;
    }
    const L=Math.max(w,h), ri=e.inn||0.005, ro=e.out||0.006;
    let d=new Uint8ClampedArray(n*4);
    morph(a,x,w,h,Math.max(1,Math.round(L*(inv?ro:ri))),false);
    for(let p=0;p<n;p++)d[p*4+1]=x[p]>0.5?255:128;
    morph(b,x,w,h,Math.max(1,Math.round(L*(inv?ri:ro))),true);
    for(let p=0;p<n;p++){const i=p*4;if(x[p]<0.5)d[i+1]=0;d[i]=v[p]*255+0.5;d[i+2]=e.zone?e.zone[p]:0;d[i+3]=255;}
    if(geoActive(edits)){
      const img=item.img, W=img.naturalWidth||img.width, H=img.naturalHeight||img.height, out=new Uint8ClampedArray(n*4);
      warpData(d,out,w,h,w/W,buildGeoCached(item,edits,o,W,H));
      d=out;
    }
    const rgb=newCanvas(w,h), g=rgb.getContext('2d',RF), id=g.createImageData(w,h);
    id.data.set(d); g.putImageData(id,0,0);
    const al=newCanvas(w,h), ag=al.getContext('2d'), ad=ag.createImageData(w,h);
    for(let i=0;i<n*4;i+=4){ad.data[i]=ad.data[i+1]=ad.data[i+2]=255;ad.data[i+3]=d[i];}
    ag.putImageData(ad,0,0);
    const r={rgb,a:al,zone:!!e.zone};
    keep.set(key,r);
    while(keep.size>2)keep.delete(keep.keys().next().value);
    return r;
  }

  // ── An outline to remove ──
  // A map's outer outlines as rings of x,y in 0..10000 of the photo, grown by
  // grow (a share of its long edge) so no rim of the thing is left behind, and
  // thinned to the points that matter. Holes are filled: what shows through
  // an arm on a hip is better redrawn with the rest than left as an island.
  function selRings(m,w,h,grow){
    const n=w*h, L=Math.max(w,h), a=new Float32Array(n), b=new Float32Array(n), t=new Float32Array(n), r=Math.max(2,Math.round(L*grow));
    for(let p=0;p<n;p++)a[p]=m[p]>127?1:0;
    // grow by a square, then round its corners off
    morph(a,b,w,h,r+1,true);
    boxBlurLuma(b,t,a,w,h,Math.max(1,r>>1));
    const on=(x,y)=>x>=0&&y>=0&&x<w&&y<h&&a[y*w+x]>0.5;
    const seen=new Uint8Array(n), rings=[];
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      if(seen[y*w+x]||!on(x,y)||on(x,y-1))continue;
      // follow the edge with the inside on the right, from this pixel's top side
      const pts=[];
      let px=x, py=y, dir=0, area=0;
      for(let guard=0;guard<8*n;guard++){
        if(dir===0)seen[py*w+px]=1;
        const nx=px+(dir===0?1:dir===2?-1:0), ny=py+(dir===1?1:dir===3?-1:0);
        pts.push([nx,ny]); area+=px*ny-nx*py;
        px=nx; py=ny;
        // the two pixels ahead of this corner: ahead on the right, ahead on the left
        const rx=dir===0||dir===3?px:px-1, ry=dir===0||dir===1?py:py-1, lx=dir===0||dir===1?px:px-1, ly=dir===1||dir===2?py:py-1;
        if(!on(rx,ry))dir=(dir+1)&3; else if(on(lx,ly))dir=(dir+3)&3;
        if(px===x&&py===y&&dir===0)break;
      }
      if(area>0)rings.push({pts,area:area/2});
    }
    if(!rings.length)return [];
    const most=Math.max(...rings.map(o=>o.area));
    return rings.filter(o=>o.area>=most*0.02&&o.area>=12).map(o=>{
      let keep=thinRing(o.pts,L*0.0013);
      for(let tol=L*0.002;keep.length>260;tol*=1.5)keep=thinRing(o.pts,tol);
      const out=[];
      keep.forEach(q=>out.push(Math.round(q[0]/w*10000),Math.round(q[1]/h*10000)));
      return out;
    });
  }
  // Douglas-Peucker on a closed ring, from its two farthest-apart points
  function thinRing(pts,tol){
    const n=pts.length;
    if(n<4)return pts;
    let far=0, fd=-1;
    for(let i=1;i<n;i++){const d=Math.hypot(pts[i][0]-pts[0][0],pts[i][1]-pts[0][1]);if(d>fd){fd=d;far=i;}}
    const keep=new Uint8Array(n); keep[0]=keep[far]=1;
    const todo=[[0,far],[far,n]];
    while(todo.length){
      const [i0,i1]=todo.pop(), a=pts[i0], b=pts[i1%n], bx=b[0]-a[0], by=b[1]-a[1], L=Math.hypot(bx,by)||1;
      let m=0, mi=-1;
      for(let i=i0+1;i<i1;i++){const d=Math.abs((pts[i][0]-a[0])*by-(pts[i][1]-a[1])*bx)/L;if(d>m){m=d;mi=i;}}
      if(m>tol){keep[mi]=1;todo.push([i0,mi],[mi,i1]);}
    }
    return pts.filter((_,i)=>keep[i]);
  }

  // ── Lens blur UI ──
  let lensMode=null, lensView=false, lensBusy=false, lensProgress=null, lensError=null;
  let lensBrush=35, lensStroke=null, lensPainting=false, lensCursor=null;
  function lensBodyHTML(){
    return `<div class="lens-wrap">
      <div class="lens-intro" id="lens-intro">
        <p class="lens-lead">Blur the background like a wide-aperture lens. AI on your device works out what\u2019s near and far and outlines your subject \u2014 a person, a flower, anything you tap \u2014 so it stays crisp.</p>
        <button type="button" class="lens-go" id="lens-go" onclick="feLensStart()">
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="10" cy="10" r="7"/><circle cx="10" cy="10" r="2.6"/><path d="M10 1.5v2M10 16.5v2M1.5 10h2M16.5 10h2"/></svg>
          <span id="lens-go-text">Blur background</span></button>
        <p class="lens-small" id="lens-small">The first time, this downloads about 38 MB (the AI models and the engine that runs them), and about 13 MB more to outline subjects other than people; after that they\u2019re saved on this device. Your photo is never uploaded.</p>
      </div>
      <div class="lens-progress" id="lens-progress" hidden>
        <div class="lens-bar"><span id="lens-bar-fill"></span></div>
        <span class="lens-progress-text" id="lens-progress-text"></span>
      </div>
      <p class="lens-error" id="lens-error" hidden></p>
      <div class="lens-controls" id="lens-controls" hidden>
        <div class="lens-focus">
          <div class="lens-row">
            <span class="lens-label">Focus</span>
            <button type="button" class="fe-reset-btn" id="ln-auto" onclick="feLensAuto()" title="Let the AI choose what stays sharp">Auto</button>
            <button type="button" class="fe-reset-btn" id="ln-view" onclick="feLensView()" title="See the AI\u2019s depth map: warm is near, cool is far, green is sharp">Show depth</button>
          </div>
          <p class="lens-tip"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="6.2"/><circle cx="10" cy="10" r="1.3" fill="currentColor" stroke="none"/><path d="M10 1.2v3.2M10 15.6v3.2M1.2 10h3.2M15.6 10h3.2"/></svg><span id="lens-tip-text"></span></p>
          <p class="lens-status" id="lens-status" aria-live="polite"></p>
        </div>
        <div class="fe-adjust-grid lens-grid">
          ${miniRow('ln-amount','Blur',0,100,50,"feSetLens('amount',this.value)")}
          ${miniRow('ln-range','Focus range',0,100,30,"feSetLens('range',this.value)",' data-hold="lensband"')}
          ${miniRow('ln-boost','Highlights',0,100,30,"feSetLens('boost',this.value)")}
        </div>
        <div class="lens-row">
          <span class="lens-label">Bokeh</span>
          ${['soft','round','bubble'].map(k=>`<button type="button" class="mix-mode lens-shape" data-shape="${k}" onclick="feLensShape('${k}')">${k[0].toUpperCase()+k.slice(1)}</button>`).join('')}
        </div>
        <div class="lens-row">
          <span class="lens-label">Subject</span>
          <button type="button" class="fe-reset-btn" id="ln-protect" onclick="feLensProtect()" title="Keep the subject crisp to its edges, even a person\u2019s hair" aria-pressed="true">Keep sharp</button>
        </div>
        <div class="lens-row">
          <span class="lens-label">Refine</span>
          <button type="button" class="fe-reset-btn" id="ln-sharp" onclick="feLensMode('sharp')">Paint sharp</button>
          <button type="button" class="fe-reset-btn" id="ln-blur" onclick="feLensMode('blur')">Paint blur</button>
          <button type="button" class="fe-reset-btn" id="ln-clear" onclick="feLensClear()">Clear</button>
        </div>
        <div class="fe-adjust-grid lens-grid" id="ln-brush-row" hidden>
          ${miniRow('ln-brush','Brush',1,100,35,"feLensBrush(this.value)")}
        </div>
      </div>
    </div>`;
  }
  function lensSetProgress(p){
    lensProgress=p;
    const f=document.getElementById('lens-bar-fill'), t=document.getElementById('lens-progress-text');
    if(f)f.style.width=Math.round((p.frac||0)*100)+'%';
    if(t)t.textContent=p.text||'';
  }
  function syncLensUI(){
    const wrap=document.querySelector('.lens-wrap');
    if(!wrap)return;
    const item=queue[queueIdx], L=edits.lens, on=!!(L&&L.on), ready=!!(item&&item._lens&&item._lens.ready);
    const intro=document.getElementById('lens-intro'), prog=document.getElementById('lens-progress');
    const ctl=document.getElementById('lens-controls'), err=document.getElementById('lens-error');
    intro.hidden=lensBusy||(on&&ready);
    prog.hidden=!lensBusy;
    ctl.hidden=!(on&&ready)||lensBusy;
    err.hidden=!lensError; err.textContent=lensError||'';
    const go=document.getElementById('lens-go-text');
    if(go)go.textContent=lensError?'Try again':(on&&!ready?'Analyse this photo':'Blur background');
    const small=document.getElementById('lens-small');
    if(small)small.hidden=!!(ai.sess.depth);
    if(lensProgress)lensSetProgress(lensProgress);
    if(!(on&&ready)){
      if(lensMode||lensView){lensMode=null;lensView=false;lensStroke=null;lensCursor=null;idleCursor();scheduleDraw();}
      return;
    }
    const set=(id,v,min,max,def)=>{const el=document.getElementById('slider-'+id);if(el)el.value=v;syncSlider(id,v,min,max,def);};
    set('ln-amount',L.amount,0,100,50); set('ln-range',L.range==null?30:L.range,0,100,30);
    set('ln-boost',L.boost==null?30:L.boost,0,100,30); set('ln-brush',lensBrush,1,100,lensBrush);
    wrap.querySelectorAll('.lens-shape').forEach(b=>b.classList.toggle('active',b.dataset.shape===(L.shape||'round')));
    const tog=(id,v)=>{const b=document.getElementById(id);if(b){b.classList.toggle('on',!!v);b.setAttribute('aria-pressed',v?'true':'false');}};
    tog('ln-auto',!L.focus); tog('ln-sharp',lensMode==='sharp'); tog('ln-blur',lensMode==='blur');
    tog('ln-view',lensView); tog('ln-protect',L.protect!==false);
    const info=lensInfo(item,L), oe=lensObjCurrent(item,L), outlining=!!(oe&&!oe.done);
    const pr=document.getElementById('ln-protect'); if(pr)pr.disabled=!info.kind;
    const ns=(L.strokes||[]).length, cl=document.getElementById('ln-clear');
    if(cl){cl.disabled=!ns;cl.setAttribute('aria-label',ns?'Clear '+ns+' brush stroke'+(ns>1?'s':''):'No brush strokes to clear');}
    document.getElementById('ln-brush-row').hidden=!(lensMode==='sharp'||lensMode==='blur');
    // what a tap on the photo does now
    const tip=document.getElementById('lens-tip-text');
    if(tip)tip.textContent=lensMode==='sharp'?'Painting what stays sharp \u2014 tap Paint sharp again to stop'
      :lensMode==='blur'?'Painting what blurs \u2014 tap Paint blur again to stop'
      :lensTapWord()+' the photo to focus there \u00b7 drag the ring to fine-tune';
    const st=document.getElementById('lens-status');
    if(!st)return;
    st.classList.toggle('busy',outlining);
    st.textContent=outlining?(lensOutlineText||'Outlining\u2026')
      :L.focus?(info.kind==='object'?'Focused on what you chose, outlined by AI so its edges stay crisp.'
        :info.kind==='person'?'Focused on the person.'
        :oe&&oe.failed?'Couldn\u2019t outline that, so it\u2019s focused at its distance.'
        :'Focused at the distance you chose.')
      :info.kind==='person'?'Auto: focused on the person the AI found.'
      :item._lens.autoSharp?(info.kind==='object'
        ?'Auto: kept sharp what\u2019s in focus in your photo, its subject outlined by AI.'
        :'Auto: kept sharp what\u2019s in focus in your photo.')
      :info.kind==='object'?'Auto: focused on the nearest subject, outlined by AI.'
      :'Auto: no clear subject, so the nearer things in the middle stay sharp.';
  }
  function lensTapWord(){return COARSE?'Tap':'Click';}
  function lensMsgProgress(p){lensSetProgress(p);}
  window.feLensStart=async function(){
    const item=queue[queueIdx];
    if(!item||lensBusy)return;
    lensBusy=true; lensError=null; lensProgress={text:'Starting\u2026',frac:0.01};
    syncLensUI();
    try{
      await lensEnsure(item,lensMsgProgress);
      if(queue[queueIdx]===item&&!(edits.lens&&edits.lens.on)){
        pushHistory();
        edits.lens={on:true,amount:50,range:30,boost:30,shape:'round',focus:null,protect:true,strokes:[]};
        if(queue[queueIdx])queue[queueIdx].edits=edits;
      }
    }catch(err){
      lensError=aiErrText(err);
      console.warn('Lens blur:',err);
    }
    lensBusy=false; lensProgress=null;
    syncLensUI(); syncSectionState(); scheduleDraw();
    // done: show what the AI kept sharp, and how to choose something else
    if(queue[queueIdx]===item&&lensReady()){
      lensFlashPending=true; idleCursor();
      flash(lensTapWord()+' the photo to focus',2600);
    }
  };
  window.feSetLens=function(k,val){
    const L=edits.lens; if(!L)return;
    L[k]=parseInt(val,10)||0;
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncLensUI();
    // While Focus range is dragged, what would be sharp glows on the photo
    // as it goes, and the blur renders once, on letting go: rendering it on
    // every move can't keep up on a phone
    if(k==='range'&&holdPreview==='lensband'){lensBandLive=true;scheduleOverlay();return;}
    if(k==='range')lensFlashPending=true;
    scheduleDraw();
  };
  window.feLensShape=function(s){
    const L=edits.lens; if(!L||L.shape===s)return;
    pushHistory(); L.shape=s; syncLensUI(); scheduleDraw();
  };
  // the refine brushes (a tap on the photo focuses, so focus needs no mode)
  window.feLensMode=function(m){
    if(m!=='sharp'&&m!=='blur')m=null;
    lensMode=lensMode===m?null:m;
    if(lensMode&&pointPick){pointPick=false;syncPointUI();}
    lensStroke=null; lensCursor=null; lensPress=null;
    idleCursor();
    syncLensUI(); scheduleOverlay();
    if(lensMode==='sharp')flash('Paint what should stay sharp');
    else if(lensMode==='blur')flash('Paint what should blur');
  };
  // Back to the AI's choice of focus. Already there, it shows what that keeps sharp
  window.feLensAuto=function(){
    const L=edits.lens; if(!L||!lensReady())return;
    if(lensMode)window.feLensMode(lensMode);
    if(!L.focus){lensStartFlash();scheduleOverlay();return;}
    pushHistory(); L.focus=null;
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    haptic(8);
    lensRefocused();
  };
  window.feLensProtect=function(){
    const L=edits.lens; if(!L)return;
    pushHistory(); L.protect=L.protect===false; syncLensUI(); scheduleDraw();
  };
  window.feLensView=function(){lensView=!lensView;syncLensUI();scheduleDraw();};
  window.feLensClear=function(){
    const L=edits.lens; if(!L||!(L.strokes&&L.strokes.length))return;
    pushHistory(); L.strokes=[]; syncLensUI(); scheduleDraw();
  };
  window.feLensBrush=function(v){lensBrush=Math.max(1,parseInt(v,10)||35);syncSlider('ln-brush',lensBrush,1,100,lensBrush);scheduleOverlay();};
  function lensBrushCss(){return Math.min(dispW,dispH)*(0.005+0.16*Math.pow(lensBrush/100,1.5));}
  function lensReady(){const it=queue[queueIdx];return !!(edits.lens&&edits.lens.on&&it&&it._lens&&it._lens.ready);}

  // pointer, while painting: a drag paints a refine stroke
  function lensPointerDown(e){
    if(!lensReady()||!lensMode)return false;
    const f=framePt(e), o=frameToOrig(f.x,f.y);
    if(o.u<0||o.u>1||o.v<0||o.v>1)return 'consumed';
    lensStroke={mode:lensMode,pts:[[o.u,o.v]],rOrig:lensBrushCss()/viewZoom()};
    lensCursor=f;
    return true;
  }
  function lensPointerMove(e){
    const f=framePt(e); lensCursor=f;
    if(!lensStroke)return;
    const o=frameToOrig(f.x,f.y), last=lensStroke.pts[lensStroke.pts.length-1], {W,H}=photoWH();
    if(Math.hypot((o.u-last[0])*W,(o.v-last[1])*H)>=lensStroke.rOrig*0.3)
      lensStroke.pts.push([Math.max(0,Math.min(1,o.u)),Math.max(0,Math.min(1,o.v))]);
    scheduleOverlay();
  }
  function lensPointerUp(cancel){
    const st=lensStroke; lensStroke=null;
    if(!st||cancel){scheduleOverlay();return;}
    const {W,H}=photoWH();
    pushHistory();
    (edits.lens.strokes=edits.lens.strokes||[]).push({mode:st.mode,pts:st.pts,size:st.rOrig/Math.min(W,H)});
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncLensUI(); scheduleDraw();
  }
  function lensHover(e){
    if(!canvasEl||!(lensMode==='sharp'||lensMode==='blur'))return;
    const r=canvasEl.getBoundingClientRect();
    const inside=e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom;
    lensCursor=inside?framePt(e):null;
    scheduleOverlay();
  }
  // ── Focusing on the photo ──
  // With Lens blur open, a tap on the photo focuses there, and a ring marks
  // the focus: the one you chose, or (dashed, AUTO) the AI's. Dragging the
  // ring makes what would be sharp glow green as it moves, and the blur
  // renders where it's let go. A drag anywhere else still moves the photo.
  const LENS_RING_R=17, LENS_TINT_A=0.42;
  let lensPress=null;        // a press on the photo: {x,y,ring,live,ox,oy,rx,ry,u,v,dirty,rest}
  let lensRestT=0;
  let lensFx=null;           // the ring closing in once focused: {t0} (0: still rendering)
  let lensTintFx=null;       // the glow: {item,canvas,t0,hold,fade} (t0 null: held)
  let lensFlashPending=false, lensBandLive=false, lensTintCache=null, lensFont=null;
  function lensTapActive(){
    return currentTab==='adjust'&&!peeking&&!lensMode&&!pointPick&&!!secOpen.lens&&lensReady();
  }
  function lensRingHit(){return COARSE?34:24;}
  // where the ring stands, in frame px
  function lensRingPt(){
    const item=queue[queueIdx], L=edits.lens;
    if(lensPress&&lensPress.ring&&lensPress.live)return {x:lensPress.rx,y:lensPress.ry,auto:false,drag:true};
    const f=L.focus||(item&&item._lens&&item._lens.autoPt);
    if(!f)return null;
    const p=origToFrame(f[0],f[1]);
    return {x:p.x,y:p.y,auto:!L.focus,drag:false};
  }
  // A press: on the ring it takes the ring (true); anywhere else it may yet
  // turn out to be a tap, or else a drag that moves the photo
  function lensPressStart(f){
    lensPress=null;
    if(!lensTapActive())return false;
    const rp=lensRingPt(), ring=!!rp&&Math.hypot(f.x-rp.x,f.y-rp.y)<=lensRingHit();
    lensPress={x:f.x,y:f.y,ring,live:false,ox:ring?rp.x-f.x:0,oy:ring?rp.y-f.y:0};
    if(ring&&canvasEl)canvasEl.style.cursor='grabbing';
    return ring;
  }
  function lensRingMove(f){
    const P=lensPress;
    if(!P.live&&Math.hypot(f.x-P.x,f.y-P.y)<(COARSE?6:3))return;
    const rx=Math.max(0,Math.min(dispW,f.x+P.ox)), ry=Math.max(0,Math.min(dispH,f.y+P.oy)), o=frameToOrig(rx,ry);
    if(!Number.isFinite(o.u)||!Number.isFinite(o.v))return;
    if(!P.live){P.live=true;lensFx=null;}
    P.rx=rx; P.ry=ry;
    P.u=Math.max(0,Math.min(1,o.u)); P.v=Math.max(0,Math.min(1,o.v)); P.dirty=true;
    // once it rests a moment, the glow takes in the whole layer it's on
    P.rest=false; clearTimeout(lensRestT);
    lensRestT=setTimeout(()=>{if(lensPress===P&&P.live){P.rest=true;P.dirty=true;scheduleOverlay();}},140);
    scheduleOverlay();
  }
  // The press is over. A tap focuses where it landed (on the ring too); the
  // ring, dragged, focuses where it was let go
  function lensPressEnd(cancel){
    const P=lensPress; lensPress=null;
    if(!P)return;
    if(P.ring&&P.live)lensTintFx=null;
    if(cancel||!lensTapActive()){scheduleOverlay();idleCursor();return;}
    if(P.ring&&P.live){lensSetFocus(P.u,P.v);return;}
    // off the photo (or nowhere: a photo not laid out yet gives NaN)
    const o=frameToOrig(P.x,P.y);
    if(!(o.u>=0&&o.u<=1&&o.v>=0&&o.v<=1)){scheduleOverlay();return;}
    lensSetFocus(o.u,o.v);
  }
  function lensSetFocus(u,v){
    const L=edits.lens; if(!L)return;
    pushHistory();
    L.focus=[u,v];
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    haptic(8);
    lensRefocused();
  }
  // fn, once the browser has shown what is drawn now (or soon, if it shows nothing)
  function afterPaint(fn){
    let done=false; const run=()=>{if(!done){done=true;fn();}};
    requestAnimationFrame(()=>setTimeout(run,0));
    setTimeout(run,150);
  }
  // Focus moved: the ring goes there at once, wide and faint, while the
  // blur renders (on a phone that takes a moment), then closes in as a
  // camera's does once focused, and what is now sharp glows briefly
  function lensRefocused(){
    lensFx={t0:0}; lensTintFx=null;
    syncLensUI(); syncSectionState(); idleCursor();
    redrawOverlays();
    afterPaint(()=>{
      if(!lensReady()){lensFx=null;return;}
      lensFlashPending=true;
      draw();
      lensFx={t0:performance.now()};
      scheduleOverlay();
    });
  }
  // What would be in focus at a point, before any outline of it is made:
  // the person there, the layer of the scene it belongs to, or its distance.
  // quick: its distance only, for a ring on the move (finding the layer
  // takes too long to do on every frame on a phone; it's found once the
  // ring rests). subj: the subject the maps hold (the person, or the
  // outline in use) is under the point, so it would stay sharp too
  function lensPreviewFocus(item,L,u,v,fx,fy,quick){
    const A=item._lens;
    let fd, hs=0;
    if(A.subjectFound&&lensSampleMap(A.matteF,A,u,v)>0.5){fd=A.subjectDepth;hs=A.subjectSpread||0;}
    else{
      const lay=quick?null:lensLayerAt(item,u,v);
      if(lay){fd=lay.depth;hs=lay.spread;}
      else fd=lensSampleMap(A.depthF,A,u,v);
    }
    let subj=false;
    const mp=item._lensMaps;
    if(L.protect!==false&&mp&&mp.data){
      const I=frameToImg(fx,fy), x=Math.floor(I.u*A.mw), y=Math.floor(I.v*A.mh);
      if(x>=0&&y>=0&&x<A.mw&&y<A.mh)subj=mp.data[(y*A.mw+x)*4+1]>128;
    }
    return {fd,hs,subj};
  }
  // What a focus at depth fd keeps sharp, as a green glow on a grid half the
  // maps' size (drawn smoothed over the photo, placed as the photo is): the
  // render's own band, refine strokes as the render takes them, and with
  // subj the subject the maps hold
  function lensTint(item,L,fd,hs,subj){
    const A=item._lens, mp=item._lensMaps;
    if(!A||!mp||!mp.data)return null;
    const key=mp.key+'|'+fd.toFixed(3)+'|'+hs.toFixed(3)+'|'+(L.range==null?30:L.range)+'|'+(subj?1:0);
    if(lensTintCache&&lensTintCache.key===key)return lensTintCache.canvas;
    const {mw,mh}=A, tw=Math.max(1,mw>>1), th=Math.max(1,mh>>1), d=mp.data, band=lensBand(L,hs);
    let cv=lensTintCache&&lensTintCache.canvas;
    if(!cv||cv.width!==tw||cv.height!==th)cv=newCanvas(tw,th);
    const g=cv.getContext('2d'), id=g.createImageData(tw,th), o=id.data;
    for(let y=0;y<th;y++)for(let x=0;x<tw;x++){
      const i=(y*2*mw+x*2)*4, q=(y*tw+x)*4;
      let c=lensCoc(d[i]/255,fd,L,band);
      const rb=(d[i+2]-128)/127;
      if(rb<-0.02)c*=1+rb; else if(rb>0.02)c+=(1-c)*rb;
      let f=c>=0.12?0:1-smooth(c/0.12);
      if(subj){let m=d[i+1]/255;if(rb>0.02)m*=1-rb;if(m>f)f=m;}
      o[q]=140; o[q+1]=228; o[q+2]=118; o[q+3]=f*255;
    }
    g.putImageData(id,0,0);
    lensTintCache={key,canvas:cv};
    return cv;
  }
  // the glow over what the current focus keeps sharp, fading after a moment
  function lensStartFlash(){
    lensFlashPending=false;
    const item=queue[queueIdx], L=edits.lens;
    if(!lensReady()||lensView)return;
    const info=lensInfo(item,L);
    lensMapsFor(item,L,orientNow(),info);
    const cv=lensTint(item,L,info.fd==null?0.6:info.fd,info.hs||0,!!info.protect);
    lensTintFx=cv?{item,canvas:cv,t0:performance.now(),hold:380,fade:900}:null;
  }
  function lensTintNow(item,now){
    const fx=lensTintFx;
    if(!fx||fx.item!==item||lensView)return null;
    if(fx.t0==null)return {canvas:fx.canvas,a:LENS_TINT_A,anim:false};
    const t=now-fx.t0;
    if(t>=fx.hold+fx.fade){lensTintFx=null;return null;}
    return {canvas:fx.canvas,a:LENS_TINT_A*(t<=fx.hold?1:1-smooth((t-fx.hold)/fx.fade)),anim:true};
  }
  // the ring: k scales it, a fades it; dashed with AUTO under it when the AI
  // chose; a green arc runs round it while the AI outlines what it's on
  function drawFocusRing(p,k,a,auto,busy,drag,now){
    const R=LENS_RING_R*k;
    if(!lensFont)lensFont=(getComputedStyle(document.documentElement).getPropertyValue('--fb')||'').trim()||'sans-serif';
    const both=w=>{ctx.strokeStyle='rgba(0,0,0,.42)';ctx.lineWidth=w+1.9;ctx.stroke();ctx.strokeStyle='rgba(255,255,255,.96)';ctx.lineWidth=w;ctx.stroke();};
    ctx.save();
    ctx.globalAlpha=a; ctx.lineCap='round';
    ctx.setLineDash(auto?[3.6,3.4]:[]);
    ctx.beginPath(); ctx.arc(p.x,p.y,R,0,Math.PI*2); both(1.4);
    ctx.setLineDash([]);
    if(!auto){
      // four ticks: in towards the point, or out while it's carried
      ctx.beginPath();
      [[1,0],[0,1],[-1,0],[0,-1]].forEach(([c,s])=>{
        const r0=drag?R+2:R-5, r1=drag?R+7:R;
        ctx.moveTo(p.x+c*r0,p.y+s*r0); ctx.lineTo(p.x+c*r1,p.y+s*r1);
      });
      both(1.4);
    }
    ctx.beginPath(); ctx.arc(p.x,p.y,1.8,0,Math.PI*2);
    ctx.shadowColor='rgba(0,0,0,.6)'; ctx.shadowBlur=2; ctx.fillStyle='rgba(255,255,255,.96)'; ctx.fill(); ctx.shadowBlur=0;
    if(busy){
      const t=(now%1100)/1100*Math.PI*2;
      ctx.beginPath(); ctx.arc(p.x,p.y,R,t,t+1.7);
      ctx.strokeStyle='#b4e89c'; ctx.lineWidth=2.6; ctx.stroke();
    }
    if(auto){
      ctx.font='600 9px '+lensFont; ctx.textAlign='center'; ctx.textBaseline='middle';
      if('letterSpacing' in ctx)ctx.letterSpacing='1px';
      const ty=p.y+R+11<=dispH-3?p.y+R+10:p.y-R-10;
      ctx.shadowColor='rgba(0,0,0,.8)'; ctx.shadowBlur=3; ctx.fillStyle='rgba(255,255,255,.95)';
      ctx.fillText('AUTO',p.x,ty);
    }
    ctx.restore();
  }
  function lensHoverRing(e){
    const r=canvasEl.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)return;
    const f=framePt(e), rp=lensRingPt();
    canvasEl.style.cursor=splitView&&splitHit(f,false)?'ew-resize'
      :rp&&Math.hypot(f.x-rp.x,f.y-rp.y)<=lensRingHit()?'move':'crosshair';
  }
  function drawLensOverlay(){
    if(currentTab!=='adjust'||peeking||!lensReady())return;
    const L=edits.lens, item=queue[queueIdx], now=performance.now();
    let again=false;
    // the glow: held while the ring is carried or Focus range dragged
    const P=lensPress;
    if(P&&P.ring&&P.live&&P.dirty){
      P.dirty=false;
      const pf=lensPreviewFocus(item,L,P.u,P.v,P.rx,P.ry,!P.rest), cv=lensTint(item,L,pf.fd,pf.hs,pf.subj);
      lensTintFx=cv?{item,canvas:cv,t0:null}:null;
    }else if(lensBandLive&&holdPreview==='lensband'){
      const info=lensInfo(item,L), cv=lensTint(item,L,info.fd==null?0.6:info.fd,info.hs||0,!!info.protect);
      lensTintFx=cv?{item,canvas:cv,t0:null}:null;
    }
    ctx.save();
    const tint=lensTintNow(item,now);
    if(tint){
      ctx.globalAlpha=tint.a; ctx.imageSmoothingEnabled=true;
      drawPlaced(ctx,Object.assign(placement(1),{img:tint.canvas}));
      ctx.globalAlpha=1;
      if(tint.anim)again=true;
    }
    if(secOpen.lens&&!lensMode){
      const rp=lensRingPt();
      if(rp&&rp.x>=-6&&rp.y>=-6&&rp.x<=dispW+6&&rp.y<=dispH+6){
        const oe=rp.drag?null:lensObjCurrent(item,L), busy=!!(oe&&!oe.done);
        let k=rp.drag?1.12:1, a=1;
        if(lensFx&&!rp.drag){
          if(!lensFx.t0){k=1.55;a=0.55;}
          else{
            const t=Math.min(1,(now-lensFx.t0)/280), e=1-Math.pow(1-t,3);
            k=1.55-0.55*e; a=0.55+0.45*e;
            if(t>=1)lensFx=null; else again=true;
          }
        }
        drawFocusRing(rp,k,a,rp.auto,busy,rp.drag,now);
        if(busy)again=true;
      }
    }
    if(lensStroke){
      const pts=lensStroke.pts.map(q=>origToFrame(q[0],q[1]));
      strokeShape(pts,lensStroke.rOrig*viewZoom(),lensStroke.mode==='sharp'?'rgba(122,200,110,.4)':'rgba(230,110,90,.4)',null);
    }
    if(lensCursor&&(lensMode==='sharp'||lensMode==='blur')){
      ctx.beginPath(); ctx.arc(lensCursor.x,lensCursor.y,lensBrushCss(),0,Math.PI*2); strokeTwice(ctx);
    }
    ctx.restore();
    if(again)scheduleOverlay();
  }

  // ══ EDIT UI ══════════════════════════════════
  let currentTab='frame';
  let thumbBase=null;   // small copy of the current image, for preset thumbnails

  window.feSetTab=function(tab){
    if(currentTab!==tab)haptic(6);
    currentTab=tab;
    if(tab==='frame')view={z:1,x:0,y:0};      // crop against the whole frame
    if(tab!=='adjust'&&pointPick){pointPick=false;syncPointUI();}
    if(tab!=='adjust'&&wbPick){wbPick=false;syncWbUI();}
    fixMode=null; fixPart=null;
    if(tab!=='adjust'){lensMode=null;lensStroke=null;lensCursor=null;lensView=false;lensTintFx=null;lensFx=null;}
    lensPress=null;
    healCursor=null; healStroke=null;
    ['frame','look','adjust','heal','mask'].forEach(t=>{
      const btn=document.getElementById('fe-tab-'+t);
      const pane=document.getElementById('fe-pane-'+t);
      if(btn){btn.classList.toggle('active',t===tab);btn.setAttribute('aria-selected',t===tab?'true':'false');}
      if(pane)pane.classList.toggle('active',t===tab);
    });
    if(tab==='mask')renderMaskUI();
    else{ brushCursor=null; eyedropMode=false; if(canvasEl){if(tab==='heal')canvasEl.style.cursor='crosshair';else idleCursor();} }
    if(tab==='heal')syncHealUI();
    if(imgEl)syncZoomUI();
    if(tab==='adjust')requestAnimationFrame(()=>{drawCurve();drawGradeWheel();syncLensUI();});
    draw();
  };

  // Build the Adjust pane once
  // ── Adjust panel: grouped sections, tone curve, colour mixer ──
  // Sixteen controls in one flat grid were hard to scan, and on a phone meant
  // a long scroll. They are grouped the way Lightroom groups them; each group
  // collapses, shows a dot when edited, and has its own Reset.
  const ADJ_SECTIONS=[
    {id:'light',name:'Light'},{id:'curve',name:'Tone curve'},{id:'colour',name:'Colour'},
    {id:'mixer',name:'Colour mixer'},{id:'grading',name:'Colour grading'},
    {id:'effects',name:'Effects'},{id:'lens',name:'Lens blur',badge:'AI'},{id:'detail',name:'Detail'}];
  const SEC_KEY='ttl_adj_sections_v1';
  let secOpen={light:true,colour:true,effects:false,detail:false,curve:false,mixer:false,grading:false,lens:false};
  try{Object.assign(secOpen,JSON.parse(localStorage.getItem(SEC_KEY)||'{}'));}catch(e){}
  let curveChan='rgb', curveDrag=null, mixBand='red', lastHist=null;
  const CURVE_COLORS={rgb:'#e8e0d4',r:'#e0574a',g:'#5fbf5a',b:'#5a8ae0'};
  // A control held down can show what it acts on, as Lightroom does with
  // Alt-drag: sharpening's mask, a point colour's reach, a perspective grid.
  let holdPreview=null;
  const HOLD_OF={shMask:'sharpmask',persV:'geogrid',persH:'geogrid',distort:'geogrid'};

  function adjRow(a){
    const v=adjDef(a), hold=HOLD_OF[a.key];
    return `<div class="adj-row${a.sub?' adj-sub':''}" id="row-${a.key}"${a.sub?` data-parent="${a.sub}"`:''}${hold?` data-hold="${hold}"`:''}>
        <span class="adj-name" data-reset-key="${a.key}" ondblclick="feResetOne('${a.key}')">${a.name}</span>
        <div class="adj-track">
          <div class="adj-rail"><div class="adj-fill" id="fill-${a.key}"></div></div>
          <input type="range" min="${a.min}" max="${a.max}" value="${v}" id="slider-${a.key}"
                 oninput="feSetAdj('${a.key}',this.value)" onpointerdown="feGestureStart()"
                 onchange="feCommit()" ondblclick="feResetOne('${a.key}')" aria-label="${a.name}">
          <div class="adj-thumb" id="thumb-${a.key}"></div>
        </div>
        <span class="adj-val" id="val-${a.key}">${v}</span>
      </div>`;
  }
  // A slider row for structured edits (grading, point colour)
  function miniRow(id,name,min,max,val,handler,extra){
    return `<div class="adj-row" id="row-${id}"${extra||''}>
        <span class="adj-name" data-reset-key="${id}" ondblclick="feResetOne('${id}')">${name}</span>
        <div class="adj-track">
          <div class="adj-rail" id="rail-${id}"><div class="adj-fill" id="fill-${id}"></div></div>
          <input type="range" min="${min}" max="${max}" value="${val}" id="slider-${id}"
                 oninput="${handler}" onpointerdown="feGestureStart()" onchange="feCommit()" aria-label="${name}">
          <div class="adj-thumb" id="thumb-${id}"></div>
        </div>
        <span class="adj-val" id="val-${id}">${val}</span>
      </div>`;
  }

  function curveBodyHTML(){
    const names={rgb:'RGB',r:'Red',g:'Green',b:'Blue'};
    return `<div class="curve-wrap">
      <div class="curve-chans" role="group" aria-label="Curve channel">
        ${['rgb','r','g','b'].map(k=>`<button type="button" class="curve-chan${k===curveChan?' active':''}" data-chan="${k}" style="--c:${CURVE_COLORS[k]}" onclick="feCurveChan('${k}')">${names[k]}</button>`).join('')}
      </div>
      <canvas id="fe-curve" class="curve-canvas" aria-label="Tone curve. Drag points to reshape tones."></canvas>
      <p class="curve-hint">Tap the curve to add a point. Drag a point off the graph, or double-click it, to remove it.</p>
    </div>`;
  }

  let mixMode='mixer', pointSel=0, pointPick=false, showPointRange=false;
  function mixerBodyHTML(){
    const rows=[['h','Hue'],['s','Saturation'],['l','Luminance']];
    return `<div class="mix-modes" role="group" aria-label="Colour tool">
        <button type="button" class="mix-mode${mixMode==='mixer'?' active':''}" data-mode="mixer" onclick="feMixMode('mixer')">Mixer</button>
        <button type="button" class="mix-mode${mixMode==='point'?' active':''}" data-mode="point" onclick="feMixMode('point')">Point colour</button>
      </div>
      <div class="mix-wrap"${mixMode==='point'?' hidden':''}>
      <div class="mix-bands" role="group" aria-label="Colour to adjust">
        ${MIX_BANDS.map(b=>`<button type="button" class="mix-band${b.id===mixBand?' active':''}" data-band="${b.id}" style="--c:${b.css}" onclick="feMixBand('${b.id}')" aria-label="${b.name}" title="${b.name}"><span></span></button>`).join('')}
        <span class="mix-name" id="fe-mix-name"></span>
      </div>
      <div class="fe-adjust-grid mix-grid">
        ${rows.map(([k,n])=>`<div class="adj-row" id="row-mx-${k}">
          <span class="adj-name" data-reset-key="mx-${k}" ondblclick="feResetOne('mx-${k}')">${n}</span>
          <div class="adj-track">
            <div class="adj-rail mix-rail-${k}"><div class="adj-fill" id="fill-mx-${k}"></div></div>
            <input type="range" min="-100" max="100" value="0" id="slider-mx-${k}"
                   oninput="feSetMix('${k}',this.value)" onpointerdown="feGestureStart()" onchange="feCommit()" aria-label="${n}">
            <div class="adj-thumb" id="thumb-mx-${k}"></div>
          </div>
          <span class="adj-val" id="val-mx-${k}">0</span>
        </div>`).join('')}
      </div>
      </div>
      <div class="point-wrap"${mixMode==='point'?'':' hidden'}>
        <div class="pt-swatches" id="fe-pt-swatches" role="group" aria-label="Picked colours"></div>
        <div class="fe-adjust-grid pt-grid" id="fe-pt-grid">
          ${miniRow('pt-dh','Hue',-100,100,0,"feSetPoint('dh',this.value)")}
          ${miniRow('pt-ds','Saturation',-100,100,0,"feSetPoint('ds',this.value)")}
          ${miniRow('pt-dl','Luminance',-100,100,0,"feSetPoint('dl',this.value)")}
          ${miniRow('pt-range','Range',0,100,50,"feSetPoint('range',this.value)",' data-hold="ptrange"')}
        </div>
        <div class="pt-tools">
          <button type="button" class="fe-reset-btn" id="pt-show" onclick="fePointShow()" title="Grey out everything this colour does not reach">Show range</button>
          <button type="button" class="fe-reset-btn" id="pt-del" onclick="fePointDelete()">Delete colour</button>
        </div>
        <p class="pt-hint" id="pt-hint">Tap <b>Pick</b>, then tap a colour in the photo. Its hue, saturation and luminance then move on their own.</p>
      </div>`;
  }

  const GRADE_NAMES={shadows:'Shadows',midtones:'Midtones',highlights:'Highlights',global:'Global'};
  let gradeRegion='shadows';
  function gradingBodyHTML(){
    return `<div class="grade-wrap">
      <div class="grade-regions" role="group" aria-label="Tonal range to tint">
        ${GRADE_REGIONS.map(r=>`<button type="button" class="grade-region${r===gradeRegion?' active':''}" data-region="${r}" onclick="feGradeRegion('${r}')"><span class="grade-dot"></span>${GRADE_NAMES[r]}</button>`).join('')}
      </div>
      <div class="grade-main">
        <canvas id="fe-grade-wheel" class="grade-wheel" role="slider" tabindex="0" aria-label="Colour wheel: drag to choose a tint and its strength"></canvas>
        <div class="fe-adjust-grid grade-grid">
          ${miniRow('gr-h','Hue',0,360,0,"feSetGrade('h',this.value)")}
          ${miniRow('gr-s','Saturation',0,100,0,"feSetGrade('s',this.value)")}
          ${miniRow('gr-l','Luminance',-100,100,0,"feSetGrade('l',this.value)")}
        </div>
      </div>
      <div class="fe-adjust-grid grade-grid grade-shared">
        ${miniRow('gr-blend','Blending',0,100,50,"feSetGrade('blend',this.value)")}
        ${miniRow('gr-balance','Balance',-100,100,0,"feSetGrade('balance',this.value)")}
      </div>
    </div>`;
  }

  function buildAdjustGrid(){
    const grid=document.getElementById('fe-adjust-grid');
    if(!grid||grid.dataset.built)return;
    grid.innerHTML=ADJ_SECTIONS.map(sec=>{
      const body= sec.id==='curve'?curveBodyHTML()
                : sec.id==='mixer'?mixerBodyHTML()
                : sec.id==='grading'?gradingBodyHTML()
                : sec.id==='lens'?lensBodyHTML()
                : (sec.id==='colour'?`<div class="wb-row"><span class="lens-label">White balance</span><button type="button" class="fe-reset-btn" id="wb-pick" onclick="feWbPick()" aria-pressed="false"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.2 3.2l2.6 2.6M8.9 4.5l2.6 2.6-5.7 5.7-3 .4.4-3z"/><path d="M11 2.4a1.8 1.8 0 0 1 2.6 2.6l-1 1-2.6-2.6z"/></svg><span>Pick from photo</span></button></div>`:'')
                  +'<div class="fe-adjust-grid">'+ADJUSTMENTS.filter(a=>a.group===sec.id).map(adjRow).join('')+'</div>';
      return `<section class="adj-sec${secOpen[sec.id]?'':' collapsed'}" data-sec="${sec.id}">
        <div class="adj-sec-head">
          <button type="button" class="adj-sec-toggle" onclick="feToggleSection('${sec.id}')" aria-expanded="${!!secOpen[sec.id]}">
            <svg class="adj-sec-chev" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4.5l3 3 3-3"/></svg>
            <span>${sec.name}</span>${sec.badge?`<span class="adj-sec-badge">${sec.badge}</span>`:''}<span class="adj-sec-dot"></span>
          </button>
          <button type="button" class="adj-sec-reset" onclick="feResetSection('${sec.id}')">Reset</button>
        </div>
        <div class="adj-sec-body">${body}</div>
      </section>`;
    }).join('');
    grid.dataset.built='1';
    attachSliders(grid);
    attachLongPressReset(grid);
    initCurveEditor();
    initGradeWheel();
    syncMixUI();
    // perspective rows live in the Frame tab but work like every other slider
    const geo=document.getElementById('fe-geo-grid');
    if(geo&&!geo.dataset.built){
      geo.innerHTML=ADJUSTMENTS.filter(a=>a.group==='geometry').map(adjRow).join('');
      geo.dataset.built='1';
      attachSliders(geo); attachLongPressReset(geo);
    }
  }

  function adjEdited(){
    return ADJUSTMENTS.some(a=>a.group!=='look'&&a.group!=='geometry'&&adjVal(edits,a)!==adjDef(a))
        ||!curveIsIdentity(edits.curve)||mixIsActive(edits.mix)
        ||gradeIsActive(edits.grade)||pointsActive(edits.points)||!!(edits.lens&&edits.lens.on);
  }
  function sectionEdited(id){
    if(id==='curve')return !curveIsIdentity(edits.curve);
    if(id==='mixer')return mixIsActive(edits.mix)||pointsActive(edits.points);
    if(id==='grading')return gradeIsActive(edits.grade);
    if(id==='lens')return !!(edits.lens&&edits.lens.on);
    return ADJUSTMENTS.some(a=>a.group===id&&adjVal(edits,a)!==adjDef(a));
  }
  // Settings rows show only while their control is in use
  function syncSubRows(){
    document.querySelectorAll('.adj-sub').forEach(r=>{
      const p=ADJ_BY_KEY[r.dataset.parent];
      r.classList.toggle('shown',!!p&&adjVal(edits,p)!==0);
    });
  }
  function syncSectionState(){
    document.querySelectorAll('.adj-sec').forEach(el=>
      el.classList.toggle('edited',sectionEdited(el.dataset.sec)));
    const adjTab=document.getElementById('fe-tab-adjust');
    if(adjTab)adjTab.classList.toggle('edited',adjEdited());
    syncResetButton();
    const gr=document.getElementById('fe-geo-reset');
    if(gr)gr.disabled=!geoActive(edits);
  }

  window.feToggleSection=function(id){
    secOpen[id]=!secOpen[id];
    try{localStorage.setItem(SEC_KEY,JSON.stringify(secOpen));}catch(e){}
    const el=document.querySelector('.adj-sec[data-sec="'+id+'"]');
    if(el){
      el.classList.toggle('collapsed',!secOpen[id]);
      const t=el.querySelector('.adj-sec-toggle');
      if(t)t.setAttribute('aria-expanded',String(!!secOpen[id]));
    }
    if(id==='curve'&&secOpen[id])requestAnimationFrame(drawCurve);
    if(id==='grading'&&secOpen[id])requestAnimationFrame(drawGradeWheel);
    // Lens blur open: the focus ring shows, and a tap on the photo focuses
    if(id==='lens'){
      lensPress=null; idleCursor(); scheduleOverlay();
      if(secOpen.lens&&currentTab==='adjust'&&lensReady()&&!lensMode)flash(lensTapWord()+' the photo to focus',2200);
    }
  };

  window.feResetSection=function(id){
    if(!sectionEdited(id))return;
    pushHistory();
    if(id==='curve')edits.curve=null;
    else if(id==='mixer'){edits.mix=null;edits.points=null;pointSel=0;}
    else if(id==='grading')edits.grade=null;
    else if(id==='lens')edits.lens=null;      // the sync below ends any paint mode
    else ADJUSTMENTS.forEach(a=>{if(a.group===id)edits[a.key]=adjDef(a);});
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncEditUI(); scheduleDraw();
    flash((ADJ_SECTIONS.find(s=>s.id===id)||{}).name+' reset');
  };

  // ── Colour grading ──
  function gradeOf(region){
    const g=edits.grade;
    return (g&&g[region])||{h:0,s:0,l:0};
  }
  window.feGradeRegion=function(r){gradeRegion=r;syncGradeUI();};
  window.feSetGrade=function(k,val){
    const n=parseInt(val,10)||0;
    const g=edits.grade||(edits.grade={});
    if(k==='blend'||k==='balance')g[k]=n;
    else{const r=g[gradeRegion]=Object.assign({h:0,s:0,l:0},g[gradeRegion]);r[k]=n;}
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncGradeUI(); syncSectionState(); scheduleDraw();
  };
  let wheelImg=null;
  function drawGradeWheel(){
    const cv=document.getElementById('fe-grade-wheel');
    if(!cv||!cv.clientWidth)return;
    const dpr=Math.min(window.devicePixelRatio||1,2);
    const S=Math.round(cv.clientWidth*dpr);
    if(cv.width!==S||cv.height!==S){cv.width=cv.height=S;}
    if(!wheelImg||wheelImg.width!==S){
      // the disc: hue around, strength outwards, grey in the middle
      wheelImg=newCanvas(S,S);
      const g=wheelImg.getContext('2d'), im=g.createImageData(S,S), d=im.data, R=S/2-2*dpr;
      for(let y=0;y<S;y++)for(let x=0;x<S;x++){
        const dx=x+0.5-S/2, dy=y+0.5-S/2, r=Math.hypot(dx,dy), i=(y*S+x)*4;
        if(r>R+1)continue;
        let h=Math.atan2(-dy,dx)/(2*Math.PI); if(h<0)h+=1;
        const c=hslToRgb(h,Math.min(1,r/R),0.5);
        d[i]=c[0]*255*0.92+10; d[i+1]=c[1]*255*0.92+10; d[i+2]=c[2]*255*0.92+10;
        d[i+3]=255*Math.max(0,Math.min(1,R+1-r));
      }
      g.putImageData(im,0,0);
    }
    const c=cv.getContext('2d');
    c.setTransform(1,0,0,1,0,0);
    c.clearRect(0,0,S,S);
    c.drawImage(wheelImg,0,0);
    const R=S/2-2*dpr;
    const puck=(reg,active)=>{
      const v=gradeOf(reg), a=v.h*Math.PI/180, r=v.s/100*R;
      const x=S/2+Math.cos(a)*r, y=S/2-Math.sin(a)*r;
      c.beginPath(); c.arc(x,y,(active?7:3.5)*dpr,0,Math.PI*2);
      c.lineWidth=(active?2.2:1.2)*dpr; c.strokeStyle=active?'#fff':'rgba(255,255,255,.7)';
      c.fillStyle=active?'hsl('+v.h+','+v.s+'%,50%)':'rgba(0,0,0,.45)';
      c.fill(); c.stroke();
    };
    GRADE_REGIONS.forEach(r=>{if(r!==gradeRegion&&gradeOf(r).s>0)puck(r,false);});
    puck(gradeRegion,true);
  }
  function initGradeWheel(){
    const cv=document.getElementById('fe-grade-wheel');
    if(!cv||cv.dataset.wired)return;
    cv.dataset.wired='1';
    let dragging=false;
    const setFrom=e=>{
      const r=cv.getBoundingClientRect(), R=r.width/2-2;
      const dx=e.clientX-(r.left+r.width/2), dy=e.clientY-(r.top+r.height/2);
      let h=Math.atan2(-dy,dx)*180/Math.PI; if(h<0)h+=360;
      let s=Math.min(1,Math.hypot(dx,dy)/R)*100;
      if(s<3)s=0;                       // a detent in the middle: back to neutral
      const g=edits.grade||(edits.grade={});
      const reg=g[gradeRegion]=Object.assign({h:0,s:0,l:0},g[gradeRegion]);
      reg.h=Math.round(h); reg.s=Math.round(s);
      if(queue[queueIdx])queue[queueIdx].edits=edits;
      syncGradeUI(); syncSectionState(); scheduleDraw();
    };
    cv.addEventListener('pointerdown',e=>{
      e.preventDefault(); cv.setPointerCapture(e.pointerId);
      window.feGestureStart(); beginDraft(); dragging=true; setFrom(e);
    });
    cv.addEventListener('pointermove',e=>{if(dragging){e.preventDefault();setFrom(e);}});
    const end=e=>{if(!dragging)return;dragging=false;
      try{cv.releasePointerCapture(e.pointerId);}catch(_){}
      window.feCommit(); endDraft();};
    cv.addEventListener('pointerup',end); cv.addEventListener('pointercancel',end);
    cv.addEventListener('dblclick',()=>{window.feResetOne('gr-region');});
    cv.addEventListener('keydown',e=>{
      const v=gradeOf(gradeRegion);
      let h=v.h, s=v.s;
      if(e.key==='ArrowLeft')h=(h+359)%360; else if(e.key==='ArrowRight')h=(h+1)%360;
      else if(e.key==='ArrowUp')s=Math.min(100,s+1); else if(e.key==='ArrowDown')s=Math.max(0,s-1);
      else return;
      e.preventDefault(); pushHistory();
      window.feSetGrade('h',h); window.feSetGrade('s',s);
    });
  }
  function syncGradeUI(){
    document.querySelectorAll('.grade-region').forEach(b=>{
      const r=b.dataset.region, v=gradeOf(r);
      b.classList.toggle('active',r===gradeRegion);
      const dot=b.querySelector('.grade-dot');
      if(dot)dot.style.background=v.s>0?'hsl('+v.h+','+Math.max(25,v.s)+'%,52%)':'transparent';
      b.classList.toggle('edited',v.s>0||!!v.l);
    });
    const v=gradeOf(gradeRegion), g=edits.grade||{};
    const set=(id,val,min,max,def)=>{const el=document.getElementById('slider-'+id);if(el)el.value=val;syncSlider(id,val,min,max,def);};
    set('gr-h',v.h||0,0,360,0); set('gr-s',v.s||0,0,100,0); set('gr-l',v.l||0,-100,100,0);
    set('gr-blend',g.blend==null?50:g.blend,0,100,50); set('gr-balance',g.balance||0,-100,100,0);
    // hue rail shows the hues; saturation rail runs from grey to the chosen hue
    const hr=document.getElementById('rail-gr-h'), sr=document.getElementById('rail-gr-s');
    if(hr)hr.style.background='linear-gradient(90deg,hsl(0,70%,50%),hsl(60,70%,50%),hsl(120,70%,50%),hsl(180,70%,50%),hsl(240,70%,50%),hsl(300,70%,50%),hsl(360,70%,50%))';
    if(sr)sr.style.background='linear-gradient(90deg,#444,hsl('+(v.h||0)+',70%,50%))';
    drawGradeWheel();
  }

  // ── Point colour ──
  function curPoints(){return edits.points||[];}
  window.feMixMode=function(m){
    mixMode=m; pointPick=false;
    document.querySelectorAll('.mix-mode').forEach(b=>b.classList.toggle('active',b.dataset.mode===m));
    const mw=document.querySelector('.mix-wrap'), pw=document.querySelector('.point-wrap');
    if(mw)mw.hidden=m!=='mixer'; if(pw)pw.hidden=m!=='point';
    syncPointUI(); scheduleDraw();
  };
  window.fePointPick=function(){
    if(curPoints().length>=8){flash('Up to 8 colours \u2014 delete one first');return;}
    pointPick=!pointPick;
    if(pointPick&&lensMode){lensMode=null;lensStroke=null;lensCursor=null;syncLensUI();}
    if(canvasEl)canvasEl.style.cursor=pointPick?'crosshair':'grab';
    syncPointUI();
    if(pointPick)flash('Tap a colour in the photo');
  };
  // The colour as the point-colour stage sees it: after tone, curve and mixer,
  // before saturation, grading and the effects
  function samplePointColour(f){
    const v=Object.assign({},effective(edits),{points:null,saturation:0,vibrance:0,monoAmount:0,grades:[],
      lux:0,texture:0,sharpen:0,sharpness:0,fade:0,vignette:0,grain:0});
    const c=newCanvas(Math.round(dispW),Math.round(dispH)), g=c.getContext('2d',RF);
    renderBase(g,dispW,dispH,devPlacement(1),v);
    const x0=Math.max(0,Math.min(c.width-5,Math.round(f.x)-2)), y0=Math.max(0,Math.min(c.height-5,Math.round(f.y)-2));
    const d=g.getImageData(x0,y0,5,5).data;
    let r=0,gg=0,b=0; for(let i=0;i<d.length;i+=4){r+=d[i];gg+=d[i+1];b+=d[i+2];}
    r/=25*255; gg/=25*255; b/=25*255;
    const mx=Math.max(r,gg,b), mn=Math.min(r,gg,b), dd=mx-mn, L=(mx+mn)/2;
    let h=0; if(dd>1e-4){h=mx===r?((gg-b)/dd)%6:mx===gg?(b-r)/dd+2:(r-gg)/dd+4;h*=60;if(h<0)h+=360;}
    const S=dd<1e-4?0:Math.min(1,dd/(1-Math.abs(2*L-1)||1));
    return {h:Math.round(h),s:+S.toFixed(3),l:+L.toFixed(3),css:'rgb('+Math.round(r*255)+','+Math.round(gg*255)+','+Math.round(b*255)+')'};
  }
  function pickPointAt(f){
    const c=samplePointColour(f);
    pushHistory();
    const pts=edits.points=(edits.points||[]).slice();
    pts.push({id:'p'+Date.now().toString(36),h:c.h,s:c.s,l:c.l,css:c.css,dh:0,ds:0,dl:0,range:50});
    pointSel=pts.length-1; pointPick=false;
    if(canvasEl)canvasEl.style.cursor='grab';
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncPointUI(); syncSectionState(); scheduleDraw();
    flash(c.s<0.08?'Picked a grey \u2014 move Luminance to change it':'Colour picked \u2014 now move its sliders');
  }
  window.fePointSelect=function(i){pointSel=i;syncPointUI();scheduleDraw();};
  window.feSetPoint=function(k,val){
    const p=curPoints()[pointSel]; if(!p)return;
    p[k]=parseInt(val,10)||0;
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncPointUI(); syncSectionState(); scheduleDraw();
  };
  window.fePointShow=function(){showPointRange=!showPointRange;syncPointUI();scheduleDraw();};
  window.fePointDelete=function(){
    const pts=curPoints(); if(!pts[pointSel])return;
    pushHistory();
    pts.splice(pointSel,1);
    edits.points=pts.length?pts:null;
    pointSel=Math.max(0,pointSel-1);
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncPointUI(); syncSectionState(); scheduleDraw();
  };
  function syncPointUI(){
    const wrap=document.getElementById('fe-pt-swatches');
    if(!wrap)return;
    const pts=curPoints();
    if(pointSel>=pts.length)pointSel=Math.max(0,pts.length-1);
    wrap.innerHTML=pts.map((p,i)=>`<button type="button" class="pt-swatch${i===pointSel?' active':''}${(p.dh||p.ds||p.dl)?' edited':''}" style="--c:${p.css||'hsl('+p.h+','+Math.round(p.s*100)+'%,'+Math.round(p.l*100)+'%)'}" onclick="fePointSelect(${i})" aria-label="Picked colour ${i+1}"><span></span></button>`).join('')+
      `<button type="button" class="pt-add${pointPick?' on':''}" onclick="fePointPick()" aria-pressed="${pointPick}">${pointPick?'Tap the photo\u2026':'+ Pick'}</button>`;
    const p=pts[pointSel];
    const grid=document.getElementById('fe-pt-grid');
    if(grid)grid.classList.toggle('dimmed',!p);
    const set=(id,val,min,max,def)=>{const el=document.getElementById('slider-'+id);if(el)el.value=val;syncSlider(id,val,min,max,def);};
    set('pt-dh',p?p.dh||0:0,-100,100,0); set('pt-ds',p?p.ds||0:0,-100,100,0);
    set('pt-dl',p?p.dl||0:0,-100,100,0); set('pt-range',p?(p.range==null?50:p.range):50,0,100,50);
    const hr=document.getElementById('rail-pt-dh');
    if(hr&&p)hr.style.background='linear-gradient(90deg,hsl('+(p.h-45)+',70%,50%),hsl('+p.h+',70%,50%),hsl('+(p.h+45)+',70%,50%))';
    const sh=document.getElementById('pt-show'); if(sh){sh.classList.toggle('on',showPointRange);sh.disabled=!p;}
    const del=document.getElementById('pt-del'); if(del)del.disabled=!p;
    const hint=document.getElementById('pt-hint'); if(hint)hint.style.display=pts.length?'none':'';
  }

  // ── Tone curve editor ──
  function curvePts(ch){
    const c=edits.curve;
    return (c&&c[ch]&&c[ch].length>=2)?c[ch]:[[0,0],[1,1]];
  }
  function setCurvePts(ch,pts){
    const c=edits.curve||{};
    c[ch]=pts;
    edits.curve=c;
    if(queue[queueIdx])queue[queueIdx].edits=edits;
  }
  function curveGeom(cv){
    const W=cv.clientWidth, H=cv.clientHeight, P=12, gw=W-2*P, gh=H-2*P;
    return {W,H,P,gw,gh,
      toX:x=>P+x*gw, toY:y=>H-P-y*gh, fromX:px=>(px-P)/gw, fromY:py=>(H-P-py)/gh};
  }
  function drawCurve(){
    const cv=document.getElementById('fe-curve');
    if(!cv||!cv.clientWidth||!secOpen.curve)return;
    const dpr=Math.min(window.devicePixelRatio||1,2);
    const bw=Math.round(cv.clientWidth*dpr), bh=Math.round(cv.clientHeight*dpr);
    if(cv.width!==bw||cv.height!==bh){cv.width=bw;cv.height=bh;}
    const g=cv.getContext('2d'), G=curveGeom(cv);
    g.setTransform(dpr,0,0,dpr,0,0);
    g.fillStyle='#141414'; g.fillRect(0,0,G.W,G.H);
    const hist=lastHist&&lastHist[curveChan==='rgb'?'l':curveChan];
    if(hist){
      let pk=1; for(let i=1;i<hist.length-1;i++)pk=Math.max(pk,hist[i]);
      g.fillStyle=curveChan==='rgb'?'rgba(255,255,255,.08)':CURVE_COLORS[curveChan]+'26';
      const w=G.gw/hist.length;
      hist.forEach((v,i)=>{const h=Math.min(1,v/pk)*G.gh*0.92; g.fillRect(G.P+i*w,G.H-G.P-h,Math.ceil(w),h);});
    }
    g.strokeStyle='rgba(255,255,255,.08)'; g.lineWidth=1;
    for(let i=1;i<4;i++){
      const x=Math.round(G.toX(i/4))+.5, y=Math.round(G.toY(i/4))+.5;
      g.beginPath(); g.moveTo(x,G.P); g.lineTo(x,G.H-G.P); g.moveTo(G.P,y); g.lineTo(G.W-G.P,y); g.stroke();
    }
    g.strokeStyle='rgba(255,255,255,.16)';
    g.strokeRect(G.P+.5,G.P+.5,G.gw,G.gh);
    g.setLineDash([3,4]);
    g.beginPath(); g.moveTo(G.toX(0),G.toY(0)); g.lineTo(G.toX(1),G.toY(1)); g.stroke();
    g.setLineDash([]);
    const pts=curvePts(curveChan), lut=curveLUT(pts);
    g.strokeStyle=CURVE_COLORS[curveChan]; g.lineWidth=2;
    g.beginPath();
    for(let i=0;i<256;i++){const x=G.toX(i/255), y=G.toY(lut[i]/255); i?g.lineTo(x,y):g.moveTo(x,y);}
    g.stroke();
    pts.forEach((p,i)=>{
      const big=curveDrag&&curveDrag.i===i;
      g.beginPath(); g.arc(G.toX(p[0]),G.toY(p[1]),big?7:5.5,0,Math.PI*2);
      g.fillStyle=(big&&curveDrag.off)?'#c85a5a':CURVE_COLORS[curveChan];
      g.fill(); g.strokeStyle='rgba(0,0,0,.65)'; g.lineWidth=1.5; g.stroke();
    });
  }
  function initCurveEditor(){
    const cv=document.getElementById('fe-curve');
    if(!cv||cv.dataset.wired)return;
    cv.dataset.wired='1';
    const at=e=>{const r=cv.getBoundingClientRect();return {px:e.clientX-r.left,py:e.clientY-r.top};};
    cv.addEventListener('pointerdown',e=>{
      e.preventDefault();
      try{cv.setPointerCapture(e.pointerId);}catch(_){}
      const G=curveGeom(cv), {px,py}=at(e);
      const R=(e.pointerType==='touch'||e.pointerType==='pen')?22:10;
      const pts=curvePts(curveChan).map(p=>p.slice());
      let best=-1, bd=Infinity;
      pts.forEach((p,i)=>{const d=Math.hypot(G.toX(p[0])-px,G.toY(p[1])-py);if(d<bd){bd=d;best=i;}});
      pushHistory();
      if(bd>R){
        const x=Math.max(0.01,Math.min(0.99,G.fromX(px)));
        const near=pts.findIndex(p=>Math.abs(p[0]-x)<0.02);
        if(near>=0){best=near;}
        else{
          // the new point goes ON the curve, so a tap alone never bends it
          const y=curveLUT(pts)[Math.round(x*255)]/255;
          pts.push([x,y]); pts.sort((a,b)=>a[0]-b[0]);
          best=pts.findIndex(p=>p[0]===x);
        }
      }
      curveDrag={i:best,pts,off:false};
      setCurvePts(curveChan,pts.map(p=>p.slice()));
      beginDraft(); drawCurve(); scheduleDraw();
    });
    cv.addEventListener('pointermove',e=>{
      if(!curveDrag)return;
      e.preventDefault();
      const G=curveGeom(cv), {px,py}=at(e), pts=curveDrag.pts, i=curveDrag.i;
      const interior=i>0&&i<pts.length-1;
      const lo=i>0?pts[i-1][0]+0.02:0, hi=i<pts.length-1?pts[i+1][0]-0.02:1;
      const ry=G.fromY(py);
      // dragging an inner point well off the graph removes it, as in Lightroom
      curveDrag.off=interior&&(ry<-0.15||ry>1.15);
      pts[i]=[Math.max(lo,Math.min(hi,G.fromX(px))),Math.max(0,Math.min(1,ry))];
      setCurvePts(curveChan,(curveDrag.off?pts.filter((_,k)=>k!==i):pts).map(p=>p.slice()));
      drawCurve(); scheduleDraw();
    });
    const end=e=>{
      if(!curveDrag)return;
      try{cv.releasePointerCapture(e.pointerId);}catch(_){}
      curveDrag=null;
      if(curveIsIdentity(edits.curve))edits.curve=null;
      endDraft(); drawCurve(); syncSectionState();
    };
    cv.addEventListener('pointerup',end);
    cv.addEventListener('pointercancel',end);
    cv.addEventListener('dblclick',e=>{
      const G=curveGeom(cv), {px,py}=at(e), pts=curvePts(curveChan);
      const i=pts.findIndex((p,k)=>k>0&&k<pts.length-1&&Math.hypot(G.toX(p[0])-px,G.toY(p[1])-py)<=12);
      if(i<0)return;
      pushHistory();
      setCurvePts(curveChan,pts.filter((_,k)=>k!==i));
      if(curveIsIdentity(edits.curve))edits.curve=null;
      drawCurve(); syncSectionState(); scheduleDraw();
    });
    if(typeof ResizeObserver!=='undefined'){const curveRO=new ResizeObserver(()=>drawCurve());curveRO.observe(cv);}
  }
  window.feCurveChan=function(k){
    curveChan=k;
    document.querySelectorAll('.curve-chan').forEach(b=>b.classList.toggle('active',b.dataset.chan===k));
    drawCurve();
  };

  // ── Colour mixer ──
  function syncMixUI(){
    const band=MIX_BANDS.find(b=>b.id===mixBand)||MIX_BANDS[0];
    const v=(edits.mix&&edits.mix[band.id])||{h:0,s:0,l:0};
    ['h','s','l'].forEach(k=>{
      const el=document.getElementById('slider-mx-'+k);
      if(el)el.value=v[k]||0;
      syncSlider('mx-'+k,v[k]||0,-100,100);
      const row=document.getElementById('row-mx-'+k);
      if(row)row.classList.toggle('changed',(v[k]||0)!==0);
    });
    const nm=document.getElementById('fe-mix-name');
    if(nm)nm.textContent=band.name;
    document.querySelectorAll('.mix-band').forEach(b=>{
      b.classList.toggle('active',b.dataset.band===band.id);
      const m=edits.mix&&edits.mix[b.dataset.band];
      b.classList.toggle('edited',!!(m&&(m.h||m.s||m.l)));
    });
    // Each rail previews what its slider does to this colour
    const wrap=document.querySelector('.mix-wrap');
    if(wrap){
      wrap.style.setProperty('--h1','hsl('+(band.hue-30)+',70%,55%)');
      wrap.style.setProperty('--h2','hsl('+(band.hue+30)+',70%,55%)');
      wrap.style.setProperty('--s1','hsl('+band.hue+',0%,55%)');
      wrap.style.setProperty('--s2','hsl('+band.hue+',85%,55%)');
      wrap.style.setProperty('--l1','hsl('+band.hue+',70%,22%)');
      wrap.style.setProperty('--l2','hsl('+band.hue+',70%,80%)');
    }
  }
  window.feMixBand=function(id){mixBand=id;syncMixUI();};
  window.feSetMix=function(k,val){
    const n=parseInt(val,10)||0;
    const mix=edits.mix||{};
    const b=mix[mixBand]=mix[mixBand]||{h:0,s:0,l:0};
    b[k]=n;
    edits.mix=mixIsActive(mix)?mix:null;
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncSlider('mx-'+k,n,-100,100);
    const row=document.getElementById('row-mx-'+k);
    if(row)row.classList.toggle('changed',n!==0);
    document.querySelectorAll('.mix-band').forEach(el=>{
      const m=edits.mix&&edits.mix[el.dataset.band];
      el.classList.toggle('edited',!!(m&&(m.h||m.s||m.l)));
    });
    syncSectionState(); scheduleDraw();
  };


  // Paint one slider's rail/thumb to match its value
  function syncSlider(key,val,min,max,def){
    def=def||0;
    const fill=document.getElementById('fill-'+key);
    const thumb=document.getElementById('thumb-'+key);
    const out=document.getElementById('val-'+key);
    const row=document.getElementById('row-'+key);
    if(!fill||!thumb)return;
    const pct=(val-min)/(max-min)*100;
    if(min<0){
      // Bipolar slider: fill grows out from the centre
      const zero=(0-min)/(max-min)*100;
      fill.style.left=Math.min(pct,zero)+'%';
      fill.style.width=Math.abs(pct-zero)+'%';
    }else{
      fill.style.left='0%';
      fill.style.width=pct+'%';
    }
    thumb.style.left=pct+'%';
    if(out)out.textContent=(val>0&&min<0?'+':'')+val;
    if(row)row.classList.toggle('changed',val!==def);
    syncSteps(thumb.parentElement,val,min,max);
  }

  function syncEditUI(){
    ADJUSTMENTS.forEach(a=>{
      const v=adjVal(edits,a);
      const s=document.getElementById('slider-'+a.key);
      if(s)s.value=v;
      syncSlider(a.key,v,a.min,a.max,adjDef(a));
    });
    syncSubRows();
    syncGradeUI();
    syncPointUI();
    syncHealUI();
    syncLensUI();
    const st=edits.strength==null?100:edits.strength;
    const ss=document.getElementById('slider-strength');
    if(ss)ss.value=st;
    syncSlider('strength',st,0,100);

    const strengthWrap=document.getElementById('fe-look-strength');
    if(strengthWrap)strengthWrap.classList.toggle('dimmed',edits.look==='original');

    document.querySelectorAll('.look-card').forEach(c=>
      c.classList.toggle('active',c.dataset.look===edits.look));

    const anyAdj=adjEdited();
    const lookTab=document.getElementById('fe-tab-look');
    const adjTab=document.getElementById('fe-tab-adjust');
    if(lookTab)lookTab.classList.toggle('edited',edits.look!=='original'||(edits.lux||0)!==0);
    if(adjTab)adjTab.classList.toggle('edited',anyAdj);

    syncResetButton();
    syncLuxRow();
    syncSectionState();
    syncMixUI();
    drawCurve();
  }

  window.feSetAdj=function(key,val){
    const n=parseInt(val,10)||0;
    edits[key]=n;
    if(key==='strength'){
      syncSlider('strength',n,0,100);
    }else{
      const a=ADJ_BY_KEY[key];
      if(a)syncSlider(key,n,a.min,a.max,adjDef(a));
      if(a&&ADJUSTMENTS.some(x=>x.sub===key))syncSubRows();
    }
    syncSectionState();
    if(key==='lux'){syncLuxRow();
      const lookTab=document.getElementById('fe-tab-look');
      if(lookTab)lookTab.classList.toggle('edited',edits.look!=='original'||(edits.lux||0)!==0);}
    scheduleDraw();
  };

  window.feSetLook=function(id){
    clearTimeout(lookHoverT); lookHover=null;
    if(edits.look!==id)pushHistory();
    edits.look=id;
    if(edits.strength==null)edits.strength=100;
    syncEditUI();
    scheduleDraw();
  };

  // For a photo opened again this is Start over: back to the original as it
  // first came, crop and all. One step, so Undo brings everything back.
  window.feResetEdits=function(){
    const again=queue[queueIdx]&&queue[queueIdx].again;
    pushHistory();
    edits=blankEdits();
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    if(again){ratioBase=[4,3];isFree=false;activeMaskId=activeCompId=activeSpotId=null;freshFrame();}
    else{
      straighten=0;rotQuarter=0;flipH=1;flipV=1;
      applyGeometry();
      resetView();
    }
    syncEditUI(); syncGeoUI();
    if(currentTab==='mask')renderMaskUI();
    draw();
    if(again)flash('Back to the original \u2014 Undo brings your edits back',2600);
  };
  function syncResetButton(){
    const b=document.getElementById('fe-reset-btn'), again=!!(queue[queueIdx]&&queue[queueIdx].again); if(!b)return;
    b.textContent=again?'Start over':'Reset';
    b.title=again?'Back to the original, without any edits or crop':'';
    b.disabled=!again&&!isEdited(edits);
    // Skip leaves a photo as it came. For this one that is what closing does,
    // and a phone needs the room for the longer button
    const s=document.querySelector('.fe-actions .fe-skip-btn'); if(s)s.style.display=again?'none':'';
  }

  // ── Straighten / rotate / flip ──
  function syncRatioCards(){
    document.querySelectorAll('.ratio-card').forEach(b=>{
      const nat=imgEl&&frameW*frameH===imgEl.naturalWidth*imgEl.naturalHeight&&frameW>50;
      const want=isFree?'free':nat?'orig':(Math.max(frameW,frameH)+'/'+Math.min(frameW,frameH));
      b.classList.toggle('active',b.dataset.ratio===want);
    });
  }
  function syncGeoUI(){
    const s=document.getElementById('slider-straighten');
    if(s)s.value=straighten;
    syncSlider('straighten',straighten,-45,45);
    const row=document.getElementById('row-straighten');
    if(row)row.classList.toggle('changed',straighten!==0);
    const tab=document.getElementById('fe-tab-frame');
    if(tab)tab.classList.toggle('edited',straighten!==0||rotQuarter!==0||flipH!==1||flipV!==1);
  }
  window.feStraighten=function(val){
    straighten=parseFloat(val)||0;
    syncGeoUI();
    applyGeometry();
  };
  window.feRotate90=function(dir){
    pushHistory();
    const ox=cx-dispW/2, oy=cy-dispH/2, h0=dispH;
    rotQuarter=((rotQuarter+dir)%4+4)%4;
    // A quarter turn swaps the frame's orientation, so rebuild it
    const turns=!lockedRatio&&(isFree||ratioBase[0]!==ratioBase[1]);
    if(turns){
      if(isFree){if(freeR)freeR=1/freeR;}
      else{portrait=!portrait;const t=frameW;frameW=frameH;frameH=t;}
      buildCanvas();syncRatioCards();syncOrientationUI();
    }
    if(turns||Math.abs(dispW-dispH)<1){
      // the part of the photo you framed turns with it
      const k=dispW/h0;
      scale*=k; cx=dispW/2-dir*oy*k; cy=dispH/2+dir*ox*k;
      minScale=minScaleFor(); if(scale<minScale)scale=minScale;
      clamp(); syncZoomUI(); draw();
    }else resetView();
    syncGeoUI();
  };
  window.feFlip=function(axis){
    pushHistory();
    if(axis==='h')flipH=-flipH; else flipV=-flipV;
    syncGeoUI();
    scheduleDraw();
  };

  // ── Auto-enhance ──
  // Reads the photo as it is framed and sets the basic tone and colour: how
  // bright it is, what hides in its shadows and highlights, its black and
  // white points, any colour cast, and how strong its colours are. Each move is
  // held back, and more so for a photo that is dark or bright on purpose.
  // Pressing it again puts things back as they were.
  let autoDone=null;
  window.feAuto=function(){
    if(!imgEl)return;
    if(autoDone&&autoDone.item===queue[queueIdx]&&autoDone.after===JSON.stringify(edits)){
      pushHistory();
      edits=JSON.parse(autoDone.before); autoDone=null;
      if(queue[queueIdx])queue[queueIdx].edits=edits;
      syncEditUI(); draw(); flash('Auto off');
      return;
    }
    const before=JSON.stringify(edits);
    pushHistory();
    const k0=200/Math.max(dispW,dispH), c=newCanvas(dispW*k0,dispH*k0), cc=c.getContext('2d',RF);
    cc.save(); cc.scale(c.width/dispW,c.height/dispH); drawPlaced(cc,framePlacement(1)); cc.restore();
    const d=cc.getImageData(0,0,c.width,c.height).data;
    const hist=new Uint32Array(256), top=new Uint32Array(256);
    let total=0, satSum=0, nR=0, nG=0, nB=0, nN=0;
    for(let i=0;i<d.length;i+=4){
      const r=d[i],g=d[i+1],b=d[i+2], mx=Math.max(r,g,b), mn=Math.min(r,g,b), l=0.2126*r+0.7152*g+0.0722*b;
      hist[l|0]++; top[mx]++;
      satSum+=mx-mn;
      total++;
      // nearly grey things (a wall, a road, a cloud) show the colour of the light
      if(l>45&&l<225&&mx-mn<mx*0.16){nR+=r;nG+=g;nB+=b;nN++;}
    }
    const pct=p=>{let acc=0,want=total*p;for(let i=0;i<256;i++){acc+=hist[i];if(acc>=want)return i;}return 255;};
    // 0.25%/99.75% rather than 1%/99%: a small but legitimate bright area (a
    // sky gap, a sunlit rock) should not be clipped away by an auto button.
    const lo=pct(0.0025), hi=pct(0.9975);
    const clampV=(v,a,b2)=>Math.round(Math.max(a,Math.min(b2,v)));
    // Auto sets the basic tone and colour sliders only, the ones Lightroom's
    // Auto sets. Everything else (masks, spots, curve, mixer, grading, point
    // colours, effects, perspective) stays exactly as it was: Auto used to
    // rebuild the edit from scratch and silently threw those away.
    const e=JSON.parse(JSON.stringify(edits));
    ADJUSTMENTS.forEach(a=>{if(a.group==='light')e[a.key]=0;});
    e.vibrance=0; e.saturation=0;
    // Brightness towards the middle, part of the way: a night street or a misty
    // morning keeps its mood (the further off, the more likely it's meant)
    const med=Math.max(4,pct(0.5)), low=med<38, high=med>205;
    const stops=Math.log2((0.45*med+0.55*118)/med)*(low||high?0.35:0.7);
    // but never so far that a bright sky burns out (by its strongest channel: a
    // red sunset runs out of red long before it looks bright)
    let hiTop=255; for(let a=0;hiTop>70;hiTop--){a+=top[hiTop];if(a>=total*0.04)break;}
    const room=Math.max(0.04,Math.log2(240/hiTop)+0.08);
    e.brightness=clampV(Math.max(-0.5,Math.min(0.8,room,stops))*125,-60,90);
    const gain=Math.pow(2,e.brightness/125);
    const share=(a,b2)=>{let s=0;for(let i=a;i<=b2;i++)s+=hist[i];return s/total;};
    // open heavy shadows and rein in bright skies, in step with how much of the
    // photo they fill
    const dark=share(0,Math.min(255,Math.round(46/gain))), bright=share(Math.min(255,Math.round(214/gain)),255);
    e.shadows=clampV(dark*95*(low?0.5:1),0,46);
    e.highlights=-clampV(bright*170,0,52);
    // The black and white points, straight from the histogram. Contrast alone
    // tops out well short of the stretch a flat photo needs.
    if(hi-lo>8){
      e.blacks=-clampV((lo*gain-6)/128*100,-12,100);
      e.whites=clampV((249-Math.min(255,hi*gain))/128*100,-12,70);
    }
    // a narrow middle wants a little contrast
    const mid=pct(0.8)-pct(0.2);
    if(mid<90)e.contrast=clampV((90-mid)*0.24,0,18);
    // A colour cast, if the greys agree on one: taken half out, so the warmth of
    // an evening isn't scrubbed away with it
    if(nN>total*0.06){
      const wb=wbFromNeutral(nR/nN,nG/nN,nB/nN);
      const soft=v2=>clampV(v2*0.5,-16,16);
      if(Math.abs(wb.warmth)>7)e.warmth=soft(wb.warmth);
      if(Math.abs(wb.tint)>7)e.tint=soft(wb.tint);
    }
    // Flat images get a modest colour lift; already-vivid ones are left alone
    const meanSat=satSum/total;
    if(meanSat<40)e.vibrance=clampV((40-meanSat)*0.9,0,36);
    edits=e;
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    autoDone={item:queue[queueIdx],before,after:JSON.stringify(edits)};
    syncEditUI();
    draw();
    flash('Auto applied \u2014 press again to undo it',2000);
  };

  // ── White balance from the photo ──
  // Tap something that ought to be grey or white, and the light's colour is
  // taken out: the warmth and tint that make that spot neutral (wbGains solved
  // backwards).
  let wbPick=false;
  function wbFromNeutral(r,g,b){
    const t=(b-r)/(0.17*Math.max(1,b+r)), M=r*(1+0.17*t), n=(g-M)/Math.max(1,0.2*g+0.1*M);
    const lim=x=>Math.round(Math.max(-100,Math.min(100,x*100)));
    return {warmth:lim(t),tint:lim(n)};
  }
  function syncWbUI(){
    const b=document.getElementById('wb-pick'); if(!b)return;
    b.classList.toggle('on',wbPick); b.setAttribute('aria-pressed',String(wbPick));
    b.querySelector('span').textContent=wbPick?(COARSE?'Tap':'Click')+' something grey or white\u2026':'Pick from photo';
  }
  window.feWbPick=function(){
    wbPick=!wbPick;
    if(wbPick){
      if(pointPick){pointPick=false;syncPointUI();}
      if(lensMode){lensMode=null;lensStroke=null;lensCursor=null;syncLensUI();}
      flash((COARSE?'Tap':'Click')+' something that should be grey or white',2400);
    }
    syncWbUI(); idleCursor();
  };
  function pickNeutralAt(f){
    const c=newCanvas(dispW,dispH), g=c.getContext('2d',RF);
    renderBase(g,dispW,dispH,devPlacement(1),{monoAmount:0});   // the photo itself, before any tone
    const x0=Math.max(0,Math.min(c.width-7,Math.round(f.x)-3)), y0=Math.max(0,Math.min(c.height-7,Math.round(f.y)-3));
    const d=g.getImageData(x0,y0,7,7).data;
    let r=0,gg=0,b=0; for(let i=0;i<d.length;i+=4){r+=d[i];gg+=d[i+1];b+=d[i+2];}
    r/=49;gg/=49;b/=49;
    if(Math.max(r,gg,b)>=252){flash('Too bright there to read its colour \u2014 try another spot',2400);return;}
    if(Math.max(r,gg,b)<14){flash('Too dark there to read its colour \u2014 try another spot',2400);return;}
    const wb=wbFromNeutral(r,gg,b), look=(allLooks().find(l=>l.id===edits.look)||LOOKS[0]).adj, k=(edits.strength==null?100:edits.strength)/100;
    pushHistory();
    // the look's own warmth counts too, so the spot itself ends up neutral
    edits.warmth=Math.max(-100,Math.min(100,Math.round(wb.warmth-(look.warmth||0)*k)));
    edits.tint=Math.max(-100,Math.min(100,Math.round(wb.tint-(look.tint||0)*k)));
    wbPick=false;
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    syncWbUI(); idleCursor(); syncEditUI(); scheduleDraw(); haptic(8);
    flash('White balance set from the photo');
  }

  // ── Copy this photo's edits across the whole batch ──
  window.feApplyAll=function(){
    if(queue.length<2)return;
    let n=0;
    queue.forEach((item,i)=>{
      if(i===queueIdx)return;
      // Spots and perspective belong to one photo's content: each photo keeps
      // its own, the way Lightroom's sync leaves them out by default
      const own=item.edits||blankEdits(), copy=JSON.parse(JSON.stringify(edits));
      copy.heal=own.heal||[];
      // so do the spots tapped to put a selection right
      (copy.masks||[]).forEach(m=>(m.components||[]).forEach(c=>{if(c.taps)c.taps=[];}));
      // lens blur settings travel; where to focus and refine strokes don't
      copy.lens=edits.lens?Object.assign({},JSON.parse(JSON.stringify(edits.lens)),{focus:null,strokes:[]}):null;
      ADJUSTMENTS.forEach(a=>{if(a.group==='geometry')copy[a.key]=own[a.key]||0;});
      item.edits=copy;
      n++;
    });
    flash('Applied to '+n+' more photo'+(n===1?'':'s'));
  };

  // ── Copy edits, paste edits ──
  // What one photo's edits look like, to put on another: in this batch, in
  // another post, or on another day, as the copy is kept on this device. What
  // belongs to one photo's content stays behind, as with Apply to all: crop,
  // perspective, heal spots and where to focus. So do masks, which were drawn
  // for what is in that photo.
  const COPY_KEY='ttl_copied_edits_v1';
  let copiedEdits;                    // undefined until looked up
  function copied(){
    if(copiedEdits===undefined){
      copiedEdits=null;
      try{const c=JSON.parse(localStorage.getItem(COPY_KEY)||'null');if(c&&c.look)copiedEdits=c;}catch(e){}
    }
    return copiedEdits;
  }
  // A look you saved goes along with edits that use it, so they still look the
  // same after it has been deleted from the list
  function withLook(e){
    const l=customLooks.find(l=>l.id===e.look); delete e.lookDef;
    if(l)e.lookDef=JSON.parse(JSON.stringify(l));
    return e;
  }
  function lendLook(e){
    const l=e&&e.lookDef;
    if(l&&l.id===e.look&&!allLooks().some(x=>x.id===l.id)){customLooks.push(l);return true;}
    return false;
  }
  function copyOf(e){
    const c=JSON.parse(JSON.stringify(e));
    delete c.masks; delete c.heal;
    ADJUSTMENTS.forEach(a=>{if(a.group==='geometry')delete c[a.key];});
    if(c.lens){c.lens.focus=null;c.lens.strokes=[];}
    return withLook(c);
  }
  function describeEdits(c){
    const on=g=>ADJUSTMENTS.some(a=>a.group===g&&adjVal(c,a)!==adjDef(a)), out=[];
    if(c.look!=='original')out.push((allLooks().find(l=>l.id===c.look)||c.lookDef||{name:'a'}).name+' look');
    if(on('look'))out.push('Lux');
    if(on('light'))out.push('light'); if(on('colour'))out.push('colour');
    if(!curveIsIdentity(c.curve))out.push('tone curve');
    if(mixIsActive(c.mix)||pointsActive(c.points))out.push('colour mixer');
    if(gradeIsActive(c.grade))out.push('grading');
    if(on('effects'))out.push('effects'); if(on('detail'))out.push('detail');
    if(c.lens&&c.lens.on)out.push('lens blur');
    return out;
  }
  window.feCopyEdits=function(){
    const c=copyOf(edits), what=describeEdits(c);
    window.feEditsMenu(false);
    if(!what.length){flash(isEdited(edits)?'Only crop, masks and heal spots here \u2014 those stay with this photo':'No edits on this photo to copy',2600);return;}
    copiedEdits=c;
    try{localStorage.setItem(COPY_KEY,JSON.stringify(c));}catch(e){}
    haptic(8); flash('Copied: '+what.join(', '),2200);
  };
  window.fePasteEdits=function(){
    const c=copied();
    window.feEditsMenu(false);
    if(!c){flash('Nothing copied yet',1800);return;}
    pushHistory();
    const own=edits, e=Object.assign(blankEdits(),JSON.parse(JSON.stringify(c)));
    e.masks=own.masks||[]; e.heal=own.heal||[];
    ADJUSTMENTS.forEach(a=>{if(a.group==='geometry')e[a.key]=own[a.key]||0;});
    // this photo's own focus and refine strokes stay, even while the blur is off
    if(e.lens){if(own.lens){e.lens.focus=own.lens.focus;e.lens.strokes=own.lens.strokes||[];}}
    else if(own.lens)e.lens=Object.assign({},own.lens,{on:false});
    edits=e; if(queue[queueIdx])queue[queueIdx].edits=edits;
    pointSel=0;
    if(lendLook(e))buildLookStrip();
    syncEditUI(); if(currentTab==='mask')renderMaskUI();
    lensForCopied(queue[queueIdx]);
    scheduleDraw(); haptic(8); flash('Edits pasted \u2014 Undo takes them off',2200);
  };
  window.feEditsMenu=function(open){
    const m=document.getElementById('fe-edits-menu'), b=document.getElementById('fe-copy-btn'); if(!m)return;
    if(open==null)open=m.hidden;
    if(m.hidden===!open)return;
    m.hidden=!open; b.setAttribute('aria-expanded',String(open));
    if(!open){document.removeEventListener('pointerdown',menuAway,true);return;}
    const c=copied(), p=document.getElementById('fe-paste');
    p.disabled=!c;
    document.getElementById('fe-menu-note').textContent=(c?'Copied: '+describeEdits(c).join(', ')+'.':'Nothing copied yet.')+
      ' Crop, heal spots, masks and focus stay with each photo.';
    document.addEventListener('pointerdown',menuAway,true);
  };
  function menuAway(e){const w=document.getElementById('fe-menu-wrap');if(!w||!w.contains(e.target))window.feEditsMenu(false);}

  function flash(msg,ms){
    const el=document.getElementById('fe-toast');
    if(!el)return;
    el.textContent=msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t=setTimeout(()=>el.classList.remove('show'),ms||1600);
  }

  // Commit a slider gesture to the undo stack when the user lets go
  let gestureStart=null;
  window.feGestureStart=function(){if(!gestureStart)gestureStart=snapshot();};
  window.feCommit=function(){
    if(!gestureStart)return;
    if(JSON.stringify(gestureStart.edits)===JSON.stringify(edits)&&
       JSON.stringify(gestureStart.geo)===JSON.stringify(geoSnapshot())){gestureStart=null;return;}
    undoStack.push(gestureStart);
    if(undoStack.length>40)undoStack.shift();
    redoStack.length=0;
    gestureStart=null;
    syncHistoryUI();
  };

  // ── Preset thumbnails, rendered from the real image ──
  function buildThumbBase(){
    const size=120;
    const iw=imgEl.naturalWidth, ih=imgEl.naturalHeight;
    const s=Math.max(size/iw,size/ih);
    const c=document.createElement('canvas');
    c.width=c.height=size;
    const cc=c.getContext('2d');
    cc.drawImage(imgEl,(size-iw*s)/2,(size-ih*s)/2,iw*s,ih*s);
    thumbBase=c;
  }

  // Looks you starred come first. On a computer, resting the pointer on a look
  // tries it on the photo itself; leaving puts things back.
  const FAV_KEY='ttl_fav_looks_v1', GROUP_NAMES={fav:'Favourites',classic:'Classic',social:'Social',retro:'Retro',pro:'Pro',saved:'Yours'};
  let favLooks=[], lookHover=null, lookHoverT=null;
  try{const f=JSON.parse(localStorage.getItem(FAV_KEY)||'[]');if(Array.isArray(f))favLooks=f;}catch(e){}
  window.feFavLook=function(id){
    const i=favLooks.indexOf(id);
    if(i<0)favLooks.push(id); else favLooks.splice(i,1);
    try{localStorage.setItem(FAV_KEY,JSON.stringify(favLooks));}catch(e){}
    const strip=document.getElementById('fe-look-strip'), at=strip?strip.scrollLeft:0;
    haptic(8); buildLookStrip(); if(strip)strip.scrollLeft=at+(i<0?70:-70);
    flash(i<0?'Added to favourites':'Removed from favourites');
  };
  function previewLook(id){
    clearTimeout(lookHoverT);
    if(COARSE)return;
    lookHoverT=setTimeout(()=>{if(lookHover===id)return;lookHover=id;scheduleDraw();},id?130:40);
  }
  function buildLookStrip(){
    const strip=document.getElementById('fe-look-strip');
    if(!strip||!imgEl)return;
    buildThumbBase();
    strip.innerHTML='';
    const all=allLooks(), favs=favLooks.map(id=>all.find(l=>l.id===id)).filter(l=>l&&l.id!=='original');
    const list=[[all[0],'first']].concat(favs.map(l=>[l,'fav']),all.slice(1).map(l=>[l,l.custom?'saved':(l.group||'classic')]));
    const groups=[], chips=document.getElementById('fe-look-groups');
    let lastGroup='first';
    list.forEach(([look,grp])=>{
      if(grp!==lastGroup){
        const lab=document.createElement('span');
        lab.className='look-group-label';
        lab.textContent=GROUP_NAMES[grp]; lab.dataset.group=grp;
        strip.appendChild(lab);
        lastGroup=grp; groups.push(grp);
      }
      const btn=document.createElement('button');
      btn.className='look-card'+(look.id===edits.look?' active':'')+(look.custom?' is-custom':'');
      btn.dataset.look=look.id;
      btn.type='button';
      btn.onclick=()=>window.feSetLook(look.id);
      if(look.custom){
        const del=document.createElement('span');
        del.className='look-del';
        del.textContent='\u00d7';
        del.title='Delete this look';
        del.onclick=ev=>{ev.stopPropagation();window.feDeleteLook(look.id);};
        btn.appendChild(del);
      }

      if(look.id!=='original'){
        const on=favLooks.includes(look.id), st=document.createElement('span');
        st.className='look-fav'+(on?' on':''); st.textContent=on?'\u2605':'\u2606';
        st.title=on?'Remove from favourites':'Add to favourites';
        st.onclick=ev=>{ev.stopPropagation();window.feFavLook(look.id);};
        btn.appendChild(st);
        btn.onmouseenter=()=>previewLook(look.id); btn.onmouseleave=()=>previewLook(null);
      }
      const shell=document.createElement('span');
      shell.className='look-thumb';
      const cv=document.createElement('canvas');
      cv.width=cv.height=120;
      const cc=cv.getContext('2d',RF);
      const preview=blankEdits();
      preview.look=look.id;
      renderPhoto(cc,120,120,{img:thumbBase,cx:60,cy:60,w:120,h:120,rot:0,fh:1,fv:1},effective(preview));
      shell.appendChild(cv);

      const nm=document.createElement('span');
      nm.className='look-name';
      nm.textContent=look.name;

      btn.appendChild(shell);
      btn.appendChild(nm);
      strip.appendChild(btn);
    });
    if(chips){
      chips.innerHTML='';
      groups.forEach(g=>{
        const b=document.createElement('button');
        b.type='button'; b.className='mix-mode'; b.textContent=g==='fav'?'\u2605 Favourites':GROUP_NAMES[g];
        b.onclick=()=>{const l=strip.querySelector('[data-group="'+g+'"]');
          if(l)l.scrollIntoView({behavior:'smooth',inline:'start',block:wideLayout()?'start':'nearest'});};
        chips.appendChild(b);
      });
    }
  }

  // ── Hold-to-compare ──
  function initCompare(){
    const b=document.getElementById('fe-compare-btn');
    if(!b||b.dataset.wired)return;
    const on=e=>{e.preventDefault();if(!isEdited(edits))return;peeking=true;b.classList.add('peeking');draw();};
    const off=()=>{if(!peeking)return;peeking=false;b.classList.remove('peeking');draw();};
    b.addEventListener('mousedown',on);
    b.addEventListener('touchstart',on,{passive:false});
    ['mouseup','mouseleave','touchend','touchcancel','blur'].forEach(ev=>b.addEventListener(ev,off));
    window.addEventListener('mouseup',off);
    b.dataset.wired='1';
  }

  // ── Keeping your work ──
  // Photos for a post are handed to the page to keep (ttlKeep, see KEEPING YOUR
  // WORK in index.html) when they are opened, and their edits a moment after
  // each change. Opened again with options.restore, the editor carries on from
  // there: the same photo, its edits and crop, and the ones already finished.
  let keepOn=false, keepT=null, keepLast='';
  function keepSoon(){if(keepOn){clearTimeout(keepT);keepT=setTimeout(window.feKeepNow,700);}}
  window.feKeepNow=function(){
    clearTimeout(keepT);
    if(!keepOn||!queue[queueIdx]||exporting)return;
    queue[queueIdx].geo=geoSnapshot();
    const s={idx:queueIdx,items:queue.map(q=>({edits:q.edits,geo:q.geo||null}))}, sig=JSON.stringify(s)+results.length;
    if(sig===keepLast)return;
    keepLast=sig;
    window.ttlKeep.state(Object.assign(JSON.parse(JSON.stringify(s)),
      {done:results.map(r=>({file:r.file,orig:r.orig?{edits:r.orig.edits,geo:r.orig.geo}:null}))}));
  };
  function editorOpen(){const o=document.getElementById('frame-overlay');return !!o&&o.classList.contains('open');}
  // A photo opened again from a post brings its edits with it (options.again),
  // and while they are as they were (item.asWas) there is nothing to lose
  function photoTouched(){
    const it=queue[queueIdx];
    return it&&it.asWas?JSON.stringify(snapshot())!==it.asWas:undoStack.length>0||isEdited(edits);
  }
  window.feHasWork=function(){return editorOpen()&&(exporting||queueIdx>0||photoTouched()||queue.some((q,i)=>i!==queueIdx&&q.edits&&isEdited(q.edits)));};

  // ── Photos that can't be opened ──
  // Which one, why, and what to do about it; the others carry on. They used to
  // be left out without a word, and if none opened, nothing happened at all.
  const RAW_KINDS=/^(cr2|cr3|crw|nef|nrw|arw|srf|sr2|dng|raf|orf|rw2|pef|srw|x3f|3fr|iiq|raw)$/i;
  async function whyNotOpen(file){
    const ext=(/\.([a-z0-9]+)$/i.exec(file.name||'')||[])[1]||'';
    let h;
    try{h=new Uint8Array(await file.slice(0,32).arrayBuffer());}
    catch(e){return ['The file couldn\u2019t be read.','If it lives in a cloud folder, download it to this device first.'];}
    if(!h.length)return ['The file is empty.','Copy it again from the camera or phone.'];
    // told by what is in the file, as names are often wrong
    const at=(i,s)=>[...s].every((c,k)=>h[i+k]===c.charCodeAt(0)), box=at(4,'ftyp')?String.fromCharCode(...h.slice(8,12)):'';
    if(/^(hei|hev|mif1|msf1)/.test(box)||/^hei[cf]$/i.test(ext))
      return ['It is a HEIC photo, which iPhones and some other phones save, and this browser can\u2019t read those.',
        'Save it as a JPEG first, or add it from the iPhone itself, which converts it for you.'];
    if(RAW_KINDS.test(ext)||box==='crx ')
      return ['It is a RAW file straight from the camera, and browsers can\u2019t read those.','Export it as a JPEG, in Lightroom, Photos or the camera itself, then add that.'];
    if(/^video\//.test(file.type)||/^(isom|mp4|qt  |M4V|avc1)/.test(box))return ['It is a video, not a photo.','Save a still from it as a JPEG, then add that.'];
    if(at(0,'II*')||at(0,'MM\0*')||at(0,'8BPS'))
      return ['It is a '+(at(0,'8BPS')?'Photoshop':'TIFF')+' file, which this browser can\u2019t read.','Save it as a JPEG or PNG, then add that.'];
    if((h[0]===0xFF&&h[1]===0xD8)||at(1,'PNG')||at(0,'GIF8')||at(8,'WEBP'))
      return ['The file is damaged, or was only partly copied.','Copy it again from where it came from.'];
    return ['It isn\u2019t a kind of photo this browser knows.','Save it as a JPEG or PNG, then add that.'];
  }
  async function sayNotOpened(files,opened){
    const why=await Promise.all(files.map(whyNotOpen)), n=files.length;
    const head=(n===1?'This photo':n+' photos')+' couldn\u2019t open', rest=opened?(opened===1?'The other one is':'The other '+opened+' are')+' open in the editor.':'';
    const d=document.createElement('dialog');
    if(!d.showModal){alert(head+'.\n\n'+files.map((f,i)=>(f.name||'Photo')+': '+why[i].join(' ')).join('\n\n')+(rest?'\n\n'+rest:''));return;}
    d.className='fe-trouble';
    const add=(tag,text,to)=>{const e=document.createElement(tag);e.textContent=text;(to||d).appendChild(e);return e;};
    d.setAttribute('aria-labelledby','fe-trouble-h'); add('h2',head).id='fe-trouble-h';
    const ul=document.createElement('ul'); d.appendChild(ul);
    // several for the same reason are named together
    const kinds=new Map(); files.forEach((f,i)=>{const k=why[i].join('|');kinds.set(k,(kinds.get(k)||[]).concat(f.name||'Photo'));});
    kinds.forEach((names,k)=>{
      const li=document.createElement('li'), [a,b]=k.split('|'); ul.appendChild(li);
      add('b',names.slice(0,4).join(', ')+(names.length>4?' and '+(names.length-4)+' more':''),li);
      add('p',names.length>1?a.replace(/^It is an? (.*?)( photo| file)/,(m,x,y)=>'They are '+x+y+'s').replace(/^It is a video, not a photo/,'They are videos, not photos').replace(/^The file (is|couldn\u2019t)/,(m,v)=>'The files '+(v==='is'?'are':v)).replace(/^It isn\u2019t a kind/,'They aren\u2019t a kind').replace('or was only','or were only'):a,li);
      add('p',names.length>1?b.replace(/ it /g,' them ').replace(/^(\w+) it\b/,'$1 them').replace(/^(\w+) them as a JPEG or PNG/,'$1 them as JPEGs or PNGs').replace(/^(\w+) them as a JPEG/,'$1 them as JPEGs').replace(/then add that/,'then add those'):b,li);
    });
    if(rest)add('p',rest).className='fe-trouble-rest';
    const ok=add('button','OK'); ok.type='button'; ok.className='fe-confirm-btn'; ok.onclick=()=>{d.close();d.remove();};
    d.addEventListener('keydown',e=>e.stopPropagation());          // Escape closes this, not the editor behind it
    d.addEventListener('close',()=>d.remove());
    document.body.appendChild(d); d.showModal();
  }

  // ── Open editor with array of Files ──
  window.openFrameEditor=function(files,opts){
    queue=[];results=[];queueIdx=0;
    const back=opts&&opts.restore;
    keepOn=false; keepLast=''; copiedEdits=undefined; window.feEditsMenu(false);      // another tab may have copied since
    const again=!!(opts&&opts.again);
    lockedRatio=(opts&&opts.lockRatio)||null;
    cancelled=false;
    isFree=false; freeR=null; cropDrag=null; lookHover=null; autoDone=null; wbPick=false; holdPeek=peeking=false;
    portrait=false;
    activeMaskId=null; activeCompId=null; handleDrag=null; brushErase=false;
    activeSpotId=null; healStroke=null; healDrag=null; healCursor=null; pointPick=false; pointSel=0;
    lensMode=null; lensView=false; lensError=null; lensStroke=null; lensCursor=null;
    lensPress=null; lensTintFx=null; lensFx=null; lensBandLive=false; lensFlashPending=false;
    beforeCache=null; frameCache=null;
    invalidateMaskCache();
    ratioBase=lockedRatio?[lockedRatio[0],lockedRatio[1]]:[4,3];
    if(lockedRatio){frameW=lockedRatio[0];frameH=lockedRatio[1];}
    else{frameW=4;frameH=3;}
    const ov=document.getElementById('frame-overlay');
    if(ov)ov.classList.toggle('ratio-locked',!!lockedRatio);
    const ttl=document.getElementById('fe-title');
    if(ttl)ttl.textContent=(opts&&opts.title)||'Frame your photo';
    hasInteracted=false;
    edits=blankEdits();
    noiseTile=null;
    straighten=0;rotQuarter=0;flipH=1;flipV=1;
    undoStack.length=0; redoStack.length=0; gestureStart=null;
    loadCustomLooks();
    buildAdjustGrid();
    initGrip();
    attachSliders();
    attachLongPressReset();
    initCompare();
    initReliableTaps();
    const hint=document.getElementById('fe-adjust-hint');
    if(hint)hint.textContent=COARSE?'Double-tap a slider to reset it':'Double-click a slider to reset it';
    const hh=document.getElementById('heal-hint');
    if(hh)hh.textContent=COARSE
      ?'Paint over anything you want gone. Tap a pin to change a spot; drag its green circle to change what it copies. Pinch to zoom in close.'
      :'Paint over anything you want gone. Click a pin to change a spot; drag its green circle to change what it copies. Space-drag pans, [ and ] resize the brush.';
    const hb=document.getElementById('fe-hint');
    if(hb&&COARSE)hb.textContent='Drag to move \u00b7 Pinch to zoom \u00b7 Double-tap a slider to reset';
    window.feSetTab('frame');
    // Reset ratio cards
    if(!lockedRatio)document.querySelectorAll('.ratio-card').forEach(b=>b.classList.toggle('active',b.dataset.ratio==='4/3'));
    let settled=0;
    const slots=new Array(files.length).fill(null), failed=[];
    const done=()=>{
      settled++;
      if(settled<files.length)return;
      if(back)slots.forEach((s,i)=>{
        const it=s&&back.items&&back.items[i]; if(!it)return;
        s.edits=Object.assign(blankEdits(),it.edits||{}); s.geo=it.geo||null;
        lendLook(s.edits);
      });
      if(again)slots.forEach(s=>{if(s){s.again=true;s.same=!!opts.same;}});
      queue=slots.filter(Boolean);
      if(failed.length)sayNotOpened(files.filter(f=>failed.includes(f)),queue.length);
      const go=()=>{
        keepOn=!!(opts&&opts.keep&&window.ttlKeep)&&queue.length>0;
        if(keepOn)window.ttlKeep.start(queue.map(q=>q.file),opts.slot==null?null:opts.slot,again);
        startQueue(back?Math.min(back.idx||0,queue.length-1):0);
      };
      const had=(back&&back.done||[]).filter(Boolean).map(d=>d instanceof Blob?{file:d}:d);
      if(!had.length){go();return;}
      // each finished photo still goes with the one it was made from
      Promise.all(had.map((d,i)=>new Promise(r=>{
        const from=slots[i]&&slots[i].file, orig=d.orig&&from?{file:from,edits:d.orig.edits,geo:d.orig.geo}:null;
        if(d.orig)d.file._fromEditor=true;
        const fr=new FileReader();fr.onload=()=>r({dataUrl:fr.result,file:d.file,orig});fr.onerror=()=>r(null);fr.readAsDataURL(d.file);})))
        .then(rs=>{results=rs.filter(Boolean);go();});
    };
    files.forEach((file,i)=>{
      const im=new Image();
      const url=URL.createObjectURL(file);
      im.onload=()=>{slots[i]={file,img:im,url,edits:blankEdits()};done();};
      im.onerror=()=>{URL.revokeObjectURL(url);failed.push(file);done();};
      im.src=url;
    });
  };

  function startQueue(from){
    if(!queue.length){
      // nothing opened: photos finished earlier still go to the post, and the
      // next photo opened doesn't land where this one was meant to
      if(results.length)finalizeFramed(); else{window._frameEditorSlotCallback=null;if(editorOpen())closeEditor();}
      return;
    }
    document.getElementById('frame-overlay').classList.add('open');
    // Show hint, auto-hide after 3s
    const hint=document.getElementById('fe-hint');
    if(hint){hint.classList.remove('hidden');clearTimeout(hintTimer);hintTimer=setTimeout(()=>hint.classList.add('hidden'),3000);}
    loadQueueItem(from||0);
  }

  // lens blur copied here from another photo: analyse this one too, if
  // the AI is already loaded (otherwise the section offers a button)
  function lensForCopied(item){
    if(!item||!edits.lens||!edits.lens.on||(item._lens&&item._lens.ready)||!ai.sess.depth||lensBusy)return;
    lensBusy=true; lensProgress={text:'Analysing this photo\u2026',frac:0.3};
    lensEnsure(item,lensMsgProgress).catch(()=>{lensError='Couldn\u2019t analyse this photo. Try again.';})
      .then(()=>{lensBusy=false;lensProgress=null;if(queue[queueIdx]===item){syncLensUI();scheduleDraw();}});
  }

  // The frame a photo starts in
  function freshFrame(){
    straighten=0;rotQuarter=0;flipH=1;flipV=1;
    // an upright photo starts in an upright frame, not cut down to a wide one
    if(!lockedRatio&&!isFree){
      portrait=imgEl.naturalHeight>imgEl.naturalWidth*1.05;
      const sq=ratioBase[0]===ratioBase[1];
      frameW=portrait&&!sq?ratioBase[1]:ratioBase[0]; frameH=portrait&&!sq?ratioBase[0]:ratioBase[1];
    }
    freeR=null;
    buildCanvas();
    resetView();
    if(!lockedRatio){syncRatioCards();syncOrientationUI();}
  }

  function loadQueueItem(idx){
    queueIdx=idx; view={z:1,x:0,y:0}; hazeAir=null;
    exporting=false;
    // developed copies of other photos are big; their analysis is kept
    queue.forEach((it,i)=>{if(i!==idx){if(it._devCache)it._devCache.clear();it._healImg=null;}});
    const item=queue[idx];
    imgEl=item.img;
    // Counter pill
    const counter=document.getElementById('frame-counter');
    if(queue.length>1){counter.textContent=`${idx+1} / ${queue.length}`;counter.classList.add('visible');}
    else{counter.classList.remove('visible');}
    // Each photo carries its own edits and framing, so stepping through a
    // batch is non-destructive and you can come back to an earlier shot.
    edits=item.edits||(item.edits=blankEdits());
    undoStack.length=0; redoStack.length=0; gestureStart=null;
    syncHistoryUI();
    // The buttons before the photo, which is given the room they leave: which
    // ones there are can change how many lines they take on a phone
    const many=queue.length>1, allBtn=document.getElementById('fe-applyall-btn');
    if(allBtn){allBtn.style.display=many?'':'none';allBtn.closest('.fe-bottom-row').classList.toggle('fe-batch',many);}
    syncResetButton();
    if(item.geo){
      geoRestore(item.geo);
    }else{
      freshFrame();
    }
    buildLookStrip();
    syncEditUI();
    syncGeoUI();
    if(!edits.masks)edits.masks=[];
    activeMaskId=null; activeCompId=null; handleDrag=null;
    activeSpotId=null; healStroke=null; healDrag=null; pointSel=0; beforeCache=null;
    lensMode=null; lensView=false; lensError=null; lensStroke=null;
    lensPress=null; lensTintFx=null; lensFx=null; lensBandLive=false; lensFlashPending=false;
    if(!edits.heal)edits.heal=[];
    lensForCopied(item);
    invalidateMaskCache();
    renderMaskUI();
    syncHealUI();
    draw();
    item.asWas=item.same?JSON.stringify(snapshot()):null;
    if(item.again)flash('This is the original, with your edits as you left them',2600);
  }

  // ── Build canvas ──
  // How big the canvas would be for a given amount of stage space. Split out of
  // buildCanvas so a resize drag can work out the target size without actually
  // rebuilding anything.
  function fitCanvasSize(availW, availH){
    const pad = (availW<520||SIDEWAYS.matches) ? 14 : 40;
    const wide=wideLayout(), capW=wide?1500:760, capH=wide?1150:760;
    const maxW=Math.min(availW-pad, capW);
    const maxH=Math.min(availH-pad, capH);
    const nat=rotQuarter%2?imgEl.naturalHeight/imgEl.naturalWidth:imgEl.naturalWidth/imgEl.naturalHeight;
    const ratio = isFree ? (freeR||nat) : (frameW/frameH);
    let cw, ch;
    if(ratio>=1){cw=maxW;ch=Math.round(maxW/ratio);}
    else{ch=maxH;cw=Math.round(maxH*ratio);}
    if(cw>maxW){cw=maxW;ch=Math.round(cw/ratio);}
    if(ch>maxH){ch=maxH;cw=Math.round(ch*ratio);}
    return {cw:Math.max(1,cw), ch:Math.max(1,ch)};
  }

  // On a wide screen the tools stand beside the photo instead of under it, and on
  // a phone on its side too, where under it they left the photo no room at all
  // (both shapes are laid out in editor.css)
  const shape=q=>window.matchMedia?window.matchMedia(q):{matches:false};
  const WIDE=shape('(min-width:900px) and (min-height:480px)');
  const SIDEWAYS=shape('(pointer:coarse) and (min-width:560px) and (max-height:479.98px)');
  function wideLayout(){return WIDE.matches;}

  function buildCanvas(){
    const wrap=document.getElementById('frame-canvas-wrap');
    const outer=document.getElementById('frame-canvas-outer');
    canvasEl=document.getElementById('frame-canvas');
    ctx=canvasEl.getContext('2d',RF);

    const fit=fitCanvasSize(wrap.clientWidth, wrap.clientHeight);
    const cw=fit.cw, ch=fit.ch;
    if(dispW>0){view.x*=cw/dispW;view.y*=ch/dispH;}
    dispW=cw; dispH=ch; clampView();

    // HiDPI — render at 2× pixel density
    // (a big screen's canvas is held to about 1.3 million pixels, so the
    // sliders stay as quick as on a small one)
    const dpr=Math.min(window.devicePixelRatio||1, 2, Math.sqrt(1.35e6/Math.max(1,cw*ch)));
    baseDpr=dpr; draftQuality=1;
    const bw=Math.round(cw*dpr), bh=Math.round(ch*dpr);
    canvasEl.width=bw; canvasEl.height=bh;
    canvasEl.style.width=cw+'px'; canvasEl.style.height=ch+'px';
    ctx.scale(bw/cw, bh/ch);   // exact ratio, so no partly-covered edge column
    outer.style.width=cw+'px'; outer.style.height=ch+'px';
  }

  // ── Reset view — image covers frame ──
  // ── Geometry ──────────────────────────────────
  // The image is positioned by its CENTRE (cx,cy) so it can rotate about the
  // frame without the maths falling apart. A rotated frame needs a larger
  // image to stay covered, so coverExtents gives the half-extents of the
  // frame expressed in the image's own rotated axes.
  // Pan limits stop one pixel short of the true edge: at the exact boundary
  // the antialiased image edge bleeds into the frame, which a JPEG (having no
  // alpha) then bakes in as a dark hairline.
  const EDGE_MARGIN=1;

  function coverExtents(w,h,r){
    const ca=Math.abs(Math.cos(r)), sa=Math.abs(Math.sin(r));
    return {hx:(w/2)*ca+(h/2)*sa, hy:(w/2)*sa+(h/2)*ca};
  }

  function totalRot(){return rotQuarter*Math.PI/2 + straighten*Math.PI/180;}

  function minScaleFor(){
    const r=totalRot();
    const swap=(rotQuarter%2)!==0;
    const iw=swap?imgEl.naturalHeight:imgEl.naturalWidth;
    const ih=swap?imgEl.naturalWidth:imgEl.naturalHeight;
    const {hx,hy}=coverExtents(dispW,dispH,r-rotQuarter*Math.PI/2);
    // A hair of overscan. At the exact covering scale the image edge lands on
    // the frame boundary and antialiasing leaves a semi-transparent hairline.
    return Math.max(2*hx/iw, 2*hy/ih)*1.004;
  }

  function resetView(){
    view={z:1,x:0,y:0};
    scale=minScale=minScaleFor();
    cx=dispW/2; cy=dispH/2;
    syncZoomUI();
    clamp();
    draw();
  }

  // Keep the frame fully covered: no blank corners at any rotation.
  function clamp(){
    const r=totalRot();
    const {hx,hy}=coverExtents(dispW,dispH,r);
    const halfW=imgEl.naturalWidth*scale/2, halfH=imgEl.naturalHeight*scale/2;
    const fx=dispW/2, fy=dispH/2;
    const dx=fx-cx, dy=fy-cy;
    const c1=Math.cos(-r), s1=Math.sin(-r);
    let qx=dx*c1-dy*s1, qy=dx*s1+dy*c1;
    const limX=Math.max(0,halfW-hx-EDGE_MARGIN), limY=Math.max(0,halfH-hy-EDGE_MARGIN);
    qx=Math.max(-limX,Math.min(limX,qx));
    qy=Math.max(-limY,Math.min(limY,qy));
    const c2=Math.cos(r), s2=Math.sin(r);
    cx=fx-(qx*c2-qy*s2);
    cy=fy-(qx*s2+qy*c2);
  }

  // Called whenever rotation changes: the minimum covering scale moves with it.
  function applyGeometry(){
    minScale=minScaleFor();
    if(scale<minScale)scale=minScale;
    clamp();
    syncZoomUI();
    scheduleDraw();
  }

  // ── Looking closer ──
  // Outside the Frame tab, zooming and dragging move the view, not the crop:
  // going in close to heal a spot or paint a mask used to re-crop the photo,
  // and the crop had to be put back by hand. The Frame tab always shows the
  // whole frame, and there zooming is cropping.
  const VIEW_MAX=8;
  let view={z:1,x:0,y:0}, viewTold=false;
  function viewMode(){return currentTab!=='frame';}
  function clampView(){
    view.z=view.z<1.001?1:Math.min(VIEW_MAX,view.z);
    view.x=Math.max(dispW*(1-view.z),Math.min(0,view.x));
    view.y=Math.max(dispH*(1-view.z),Math.min(0,view.y));
  }
  function viewZoomAround(px,py,factor){
    const z0=view.z, z1=Math.max(1,Math.min(VIEW_MAX,z0*factor)), k=z1/z0;
    view.x=px-(px-view.x)*k; view.y=py-(py-view.y)*k; view.z=z1;
    clampView(); syncZoomUI(); idleCursor();
    if(z1>1.05&&!viewTold){viewTold=true;flash('Looking closer \u2014 your crop stays as it is',2400);}
  }
  window.feZoomFit=function(){
    if(viewMode()){
      if(view.z===1)return;
      view={z:1,x:0,y:0}; syncZoomUI(); idleCursor(); draw(); return;
    }
    if(scale<=minScale*1.001)return;
    pushHistory(); resetView();
  };
  // Where the photo sits on screen: in the frame, seen through the view
  function placement(){
    const P=framePlacement(1), z=view.z;
    if(z!==1){
      P.cx=P.cx*z+view.x; P.cy=P.cy*z+view.y; P.w*=z; P.h*=z;
      P.vz=z; P.vx=view.x; P.vy=view.y;
    }
    return P;
  }
  // Where it sits in the frame: the crop. sf scales it for export.
  function framePlacement(sf){
    sf=sf||1;
    return {img:imgEl, cx:cx*sf, cy:cy*sf,
            w:imgEl.naturalWidth*scale*sf, h:imgEl.naturalHeight*scale*sf,
            rot:totalRot(), fh:flipH, fv:flipV};
  }
  function orientNow(){return {q:rotQuarter,fh:flipH,fv:flipV};}
  // The same placement, drawing the developed photo (spots removed, geometry
  // corrected) at the resolution this view needs. The preview steps through
  // fixed sizes so zooming does not redevelop the photo on every notch.
  const DEV_LEVELS=[];for(let k=0;k<=24;k++)DEV_LEVELS.push(Math.pow(2,-k/4));
  function devPlacement(sf,exportScale){
    const P=exportScale?framePlacement(sf):placement(), item=queue[queueIdx];
    if(!item)return P;
    let s;
    if(exportScale)s=Math.min(1,exportScale);
    else{
      const need=Math.min(1,scale*view.z*baseDpr*(drafting?draftQuality:1));
      s=DEV_LEVELS[0];
      for(const l of DEV_LEVELS){if(l>=need-1e-6)s=l;else break;}
    }
    P.img=developedSource(item,edits,orientNow(),s);
    const L=edits.lens;
    if(L&&L.on&&item._lens&&item._lens.ready){
      const info=lensInfo(item,L), mp=lensMapsFor(item,L,orientNow(),info);
      P.lens={canvas:mp.canvas,ver:mp.key,verBase:item._lens.ver+'|'+geoSig(edits,orientNow()),fd:info.fd,protect:info.protect,kind:info.kind,hs:info.hs||0};
    }
    return P;
  }

  // ── Draw: image + rule-of-thirds overlay ──
  // The photo layer is cached after every full render, so things drawn over
  // it (a brush outline following the pointer, a stroke being painted, mask
  // pins) can be redrawn on their own without rendering the photo again.
  let frameCache=null;
  function draw(){
    if(!ctx||!imgEl)return;
    ctx.clearRect(0,0,dispW,dispH);
    // Hold-to-compare shows the photo as it came in: no spots, no geometry and
    // no masks (masks used to keep drawing on top of the "original").
    if(peeking)renderPhoto(ctx,dispW,dispH,placement(1),effective(blankEdits()),null,null);
    else{
      const v=effective(lookHover&&currentTab==='look'?Object.assign({},edits,{look:lookHover,strength:100}):edits);
      if(holdPreview==='sharpmask')v._showSharpMask=true;
      if(lensView&&currentTab==='adjust')v._lensView=true;
      if(currentTab==='adjust'&&mixMode==='point'&&(showPointRange||holdPreview==='ptrange')&&curPoints()[pointSel]){
        v.points=edits.points; v._showPoint=pointSel;
      }
      renderPhoto(ctx,dispW,dispH,devPlacement(1),v,edits.masks,overlayId());
      if(splitView)drawSplit();
    }
    if(!drafting&&!peeking)keepSoon();
    if(showClipping&&!drafting)paintClipping();
    if(!drafting)updateHistogram();
    const cw=canvasEl.width, ch=canvasEl.height;
    if(!frameCache||frameCache.width!==cw||frameCache.height!==ch)frameCache=newCanvas(cw,ch);
    const fg=frameCache.getContext('2d');
    fg.clearRect(0,0,cw,ch); fg.drawImage(canvasEl,0,0);
    // lens blur: once the blur for a new focus (or Focus range) is on screen,
    // what it keeps sharp glows for a moment
    if(lensBandLive&&holdPreview!=='lensband'){lensBandLive=false;lensFlashPending=true;}
    if(lensFlashPending&&!drafting&&!peeking)lensStartFlash();
    drawOverlays();
  }
  function redrawOverlays(){
    if(!ctx||!imgEl)return;
    if(!frameCache||frameCache.width!==canvasEl.width||frameCache.height!==canvasEl.height){draw();return;}
    ctx.save(); ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,canvasEl.width,canvasEl.height);
    ctx.drawImage(frameCache,0,0);
    ctx.restore();
    drawOverlays();
  }
  function drawOverlays(){
    drawMaskHandles();
    drawHealOverlay();
    drawLensOverlay();
    if(splitView&&!peeking)drawSplitHandle();
    if(peeking)drawTag('ORIGINAL',8,'left');
    // Rule-of-thirds grid — only while framing, so it doesn't sit over colour work.
    // While a perspective slider is held it becomes a fine grid to line up with.
    if(currentTab!=='frame')return;
    if(cropDrag){drawCropFrame();return;}
    ctx.save();
    const fine=holdPreview==='geogrid', n=fine?8:3;
    ctx.strokeStyle=fine?'rgba(255,255,255,0.32)':'rgba(255,255,255,0.18)';
    ctx.lineWidth=fine?0.75:0.5;
    for(let i=1;i<n;i++){
      const x=Math.round(dispW/n*i)+0.5;
      ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,dispH);ctx.stroke();
      const y=Math.round(dispH/n*i)+0.5;
      ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(dispW,y);ctx.stroke();
    }
    // Corner brackets
    const bLen=Math.min(16,dispW*0.06,dispH*0.06);
    const bW=1.2;
    const corners=[[0,0,1,1],[dispW,0,-1,1],[0,dispH,1,-1],[dispW,dispH,-1,-1]];
    ctx.strokeStyle='rgba(255,255,255,0.55)';
    ctx.lineWidth=bW;
    if(cropActive()){ctx.restore();drawCropFrame();return;}
    corners.forEach(([x,y,sx,sy])=>{
      ctx.beginPath();ctx.moveTo(x+sx*bLen,y);ctx.lineTo(x,y);ctx.lineTo(x,y+sy*bLen);ctx.stroke();
    });
    ctx.restore();
  }

  // ── Free crop ──
  // In Free, the frame's edges and corners drag in to cut the photo to any
  // shape. Choosing Free shows the whole photo first; choosing it again starts
  // over. (Free used to do exactly what Orig does.)
  let freeR=null, cropDrag=null;      // the shape cut so far, as width over height
  function cropZoomMax(){return isFree?12:4;}
  function cropActive(){return currentTab==='frame'&&isFree&&!lockedRatio&&!peeking;}
  function cropHit(f,isTouch){
    const cm=isTouch?40:18, m=isTouch?30:12;
    const near=(v,len,d)=>v<=d?-1:v>=len-d?1:0;
    let x=near(f.x,dispW,cm), y=near(f.y,dispH,cm);
    if(x&&y)return {x,y};
    x=near(f.x,dispW,m); y=near(f.y,dispH,m);
    // a finger takes an edge by the handle in its middle, so a drag that starts
    // near the rim can still move the photo
    if(x&&(!isTouch||Math.abs(f.y-dispH/2)<Math.max(44,dispH*0.16)))return {x,y:0};
    if(y&&(!isTouch||Math.abs(f.x-dispW/2)<Math.max(44,dispW*0.16)))return {x:0,y};
    return null;
  }
  function cropPress(f,isTouch){
    if(!cropActive())return false;
    const h=cropHit(f,isTouch); if(!h)return false;
    cropDrag={h,f0:f,x0:0,y0:0,x1:dispW,y1:dispH};
    hideHint(); haptic(6); scheduleOverlay();
    return true;
  }
  function cropMove(f){
    const D=cropDrag, MIN=Math.min(56,dispW*0.3,dispH*0.3), dx=f.x-D.f0.x, dy=f.y-D.f0.y;
    if(D.h.x<0)D.x0=Math.max(0,Math.min(D.x1-MIN,dx)); else if(D.h.x>0)D.x1=Math.min(dispW,Math.max(D.x0+MIN,dispW+dx));
    if(D.h.y<0)D.y0=Math.max(0,Math.min(D.y1-MIN,dy)); else if(D.h.y>0)D.y1=Math.min(dispH,Math.max(D.y0+MIN,dispH+dy));
    scheduleOverlay();
  }
  function cropEnd(cancel){
    const D=cropDrag; cropDrag=null;
    const w=D.x1-D.x0, h=D.y1-D.y0;
    if(cancel||(dispW-w<3&&dispH-h<3)){scheduleOverlay();return;}
    pushHistory();
    freeR=w/h;
    buildCanvas();
    const k=dispW/w;                  // what was cut out now fills the frame
    scale*=k; cx=(cx-D.x0)*k; cy=(cy-D.y0)*k;
    minScale=minScaleFor(); if(scale<minScale)scale=minScale;
    clamp(); syncZoomUI(); syncGeoUI(); haptic(8); draw();
  }
  function cropHover(e){
    const r=canvasEl.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)return;
    const h=cropHit(framePt(e),false);
    canvasEl.style.cursor=!h?'grab':h.x&&h.y?(h.x===h.y?'nwse-resize':'nesw-resize'):h.x?'ew-resize':'ns-resize';
  }
  function drawCropFrame(){
    const D=cropDrag||{x0:0,y0:0,x1:dispW,y1:dispH}, w=D.x1-D.x0, h=D.y1-D.y0;
    ctx.save();
    if(cropDrag){
      ctx.fillStyle='rgba(8,8,8,.66)';
      ctx.beginPath(); ctx.rect(0,0,dispW,dispH); ctx.rect(D.x0,D.y0,w,h); ctx.fill('evenodd');
      ctx.strokeStyle='rgba(255,255,255,.3)'; ctx.lineWidth=0.75;
      for(let i=1;i<3;i++){
        ctx.beginPath(); ctx.moveTo(D.x0+w*i/3,D.y0); ctx.lineTo(D.x0+w*i/3,D.y1);
        ctx.moveTo(D.x0,D.y0+h*i/3); ctx.lineTo(D.x1,D.y0+h*i/3); ctx.stroke();
      }
    }
    ctx.strokeStyle='rgba(255,255,255,.85)'; ctx.lineWidth=1; ctx.strokeRect(D.x0+.5,D.y0+.5,w-1,h-1);
    // corners and the middle of each edge, thick enough to ask to be held
    const L=Math.min(22,w*0.2,h*0.2), T=4, H=T/2;
    ctx.lineWidth=T; ctx.lineCap='square'; ctx.strokeStyle='#fff'; ctx.shadowColor='rgba(0,0,0,.55)'; ctx.shadowBlur=3;
    ctx.beginPath();
    [[D.x0+H,D.y0+H,1,1],[D.x1-H,D.y0+H,-1,1],[D.x0+H,D.y1-H,1,-1],[D.x1-H,D.y1-H,-1,-1]].forEach(([x,y,sx,sy])=>{
      ctx.moveTo(x+sx*L,y); ctx.lineTo(x,y); ctx.lineTo(x,y+sy*L);
    });
    const mx=D.x0+w/2, my=D.y0+h/2, l2=L*0.7;
    [[mx-l2,D.y0+H,mx+l2,D.y0+H],[mx-l2,D.y1-H,mx+l2,D.y1-H],[D.x0+H,my-l2,D.x0+H,my+l2],[D.x1-H,my-l2,D.x1-H,my+l2]]
      .forEach(q=>{ctx.moveTo(q[0],q[1]);ctx.lineTo(q[2],q[3]);});
    ctx.stroke();
    ctx.restore();
  }

  // ── Ratio cards ──
  // Match the photo's own proportions, whatever they are
  window.feOriginalRatio=function(btn){
    if(!imgEl||lockedRatio)return;
    pushHistory();
    document.querySelectorAll('.ratio-card').forEach(b=>b.classList.remove('active'));
    if(btn)btn.classList.add('active');
    isFree=false;
    const swap=(rotQuarter%2)!==0;
    frameW=swap?imgEl.naturalHeight:imgEl.naturalWidth;
    frameH=swap?imgEl.naturalWidth:imgEl.naturalHeight;
    buildCanvas();
    resetView();
  };

  window.setFrameRatio=function(w,h,btn){
    if(lockedRatio)return;
    document.querySelectorAll('.ratio-card').forEach(b=>b.classList.remove('active'));
    if(btn)btn.classList.add('active');
    pushHistory();
    isFree=(w===0); freeR=null;
    if(!isFree)ratioBase=[Math.max(w,h),Math.min(w,h)];
    applyRatio();
    if(isFree)flash('Drag an edge or a corner to crop',2600);
  };

  // Turn the chosen ratio on its end. Square and Free have no orientation.
  function applyRatio(){
    if(!isFree){
      const [a,b]=ratioBase;
      frameW = portrait ? b : a;
      frameH = portrait ? a : b;
    }
    buildCanvas();
    resetView();
    syncOrientationUI();
  }

  window.portraitState=function(){return portrait;};

  window.feToggleOrientation=function(){
    if(lockedRatio||isFree)return;
    if(ratioBase[0]===ratioBase[1])return;      // square: nothing to flip
    pushHistory();
    portrait=!portrait;
    haptic(8);
    applyRatio();
  };

  function syncOrientationUI(){
    const wrap=document.getElementById('fe-orient');
    if(!wrap)return;
    const square=(ratioBase[0]===ratioBase[1]);
    wrap.classList.toggle('disabled', !!lockedRatio||isFree||square);
    wrap.querySelectorAll('.orient-btn').forEach(b=>
      b.classList.toggle('active', (b.dataset.orient==='portrait')===portrait));
    // Ratio cards should show the shape you will actually get
    document.querySelectorAll('.ratio-card .rc-shape').forEach(sh=>{
      sh.classList.toggle('flipped', portrait&&!isFree);
    });
    document.querySelectorAll('.ratio-card').forEach(b=>{
      const r=(b.dataset.ratio||'').split('/'), lab=b.querySelector('.rc-label');
      if(r.length===2&&lab)lab.textContent=portrait&&!isFree?r[1]+':'+r[0]:r[0]+':'+r[1];
    });
  }

  // ── Zoom ──
  window.onZoomSlider=function(val){
    zoomAround(dispW/2, dispH/2, viewMode()?(val/100)/view.z:minScale*(val/100)/scale);
    scheduleDraw();
  };

  function syncZoomUI(){
    const vm=viewMode(), ratio=vm?view.z:scale/minScale, top=vm?VIEW_MAX:cropZoomMax();
    const pct=Math.max(0,Math.min(100,(ratio-1)/(top-1)*100));
    const sl=document.getElementById('frame-zoom-slider');
    if(sl){sl.max=top*100;sl.value=Math.round(ratio*100);sl.setAttribute('aria-label',vm?'Zoom in to look closer':'Zoom the crop');}
    const fill=document.getElementById('fe-zoom-fill');
    const thumb=document.getElementById('fe-zoom-thumb');
    if(fill)fill.style.width=pct+'%';
    if(thumb)thumb.style.left=pct+'%';
    const val=document.getElementById('frame-zoom-val');
    if(val)val.textContent=ratio.toFixed(1)+'×';
  }

  function zoomAround(px,py,factor){
    if(viewMode()){viewZoomAround(px,py,factor);return;}
    const newScale=Math.max(minScale, Math.min(minScale*cropZoomMax(), scale*factor));
    const af=newScale/scale;
    // Keep the point under the cursor fixed while the image grows around it
    cx=px-(px-cx)*af;
    cy=py-(py-cy)*af;
    scale=newScale;
    clamp();
    syncZoomUI();
  }

  function panBy(dx,dy){
    if(viewMode()){view.x+=dx;view.y+=dy;clampView();scheduleDraw();return;}
    cx+=dx;cy+=dy;clamp();scheduleDraw();
  }

  function hideHint(){
    if(!hasInteracted){
      hasInteracted=true;
      clearTimeout(hintTimer);
      const hint=document.getElementById('fe-hint');
      if(hint)hint.classList.add('hidden');
    }
  }

  // ── Mouse ──
  // Space or the middle button pans in the Mask and Heal tabs, where a plain
  // drag paints instead.
  function setSplitFrom(f){splitX=Math.max(0.02,Math.min(0.98,f.x/dispW));scheduleDraw();}
  function idleCursor(){
    if(!canvasEl||currentTab==='mask'||currentTab==='heal')return;
    canvasEl.style.cursor=((pointPick||wbPick||lensMode||lensTapActive())&&currentTab==='adjust')?'crosshair'
      :viewMode()&&view.z===1?'default':'grab';
  }
  // A press moves the photo only once it has gone a few pixels: a tap then
  // neither nudges it nor renders it again at draft quality, and with Lens
  // blur open it focuses where it lands
  let pressX=0, pressY=0, panLive=false;
  // Hold the photo still in Look or Adjust to see it as it came in, as photo
  // apps do; letting go brings the edit back
  let holdTimer=null, holdPeek=false;
  function holdToPeek(){
    clearTimeout(holdTimer);
    if((currentTab!=='look'&&currentTab!=='adjust')||splitView||!isEdited(edits))return;
    holdTimer=setTimeout(()=>{
      if(panLive||!dragging)return;
      holdPeek=peeking=true; lensPress=null; haptic(6); draw();
    },330);
  }
  function endHold(){
    clearTimeout(holdTimer);
    if(holdPeek){holdPeek=peeking=false;lensPress=null;draw();}
  }
  function onMouseDown(e){
    const f=framePt(e);
    if(e.button===0&&splitHit(f,false)){splitDrag=true;e.preventDefault();return;}
    const panKey=e.button===1||spaceHeld;
    if(!panKey&&e.button===0&&currentTab==='adjust'&&lensMode&&lensReady()){
      if(lensPointerDown(e)===true)lensPainting=true;
      scheduleOverlay(); e.preventDefault(); return;
    }
    if(!panKey&&e.button===0&&currentTab==='adjust'&&pointPick){pickPointAt(f);e.preventDefault();return;}
    if(!panKey&&e.button===0&&currentTab==='adjust'&&wbPick){pickNeutralAt(f);e.preventDefault();return;}
    if(!panKey&&e.button===0&&cropPress(f,false)){e.preventDefault();return;}
    if(!panKey&&currentTab==='heal'){
      if(e.button===0&&healPointerDown(e,false)===true)healDragging=true;
      scheduleOverlay(); e.preventDefault(); return;
    }
    if(!panKey&&currentTab==='mask'){
      // In the Mask tab a single pointer never pans the photo: a stray drag
      // would silently re-crop it.
      if(maskPointerActive()&&maskPointerDown(e,false)===true){maskDragging=true;beginDraft();}
      scheduleDraw(); e.preventDefault(); return;
    }
    if(!panKey&&e.button===0){if(lensPressStart(f)){e.preventDefault();return;}}
    else lensPress=null;
    dragging=true;panLive=false;pressX=lastX=e.clientX;pressY=lastY=e.clientY;
    if(!panKey&&e.button===0)holdToPeek();
    if(!viewMode()||view.z>1)canvasEl.style.cursor='grabbing';
    hideHint();e.preventDefault();}
  function onMouseMove(e){
    if(cropDrag){cropMove(framePt(e));e.preventDefault();return;}
    if(splitDrag){setSplitFrom(framePt(e));e.preventDefault();return;}
    if(healDragging){healPointerMove(e);e.preventDefault();return;}
    if(lensPainting){lensPointerMove(e);e.preventDefault();return;}
    if(maskDragging){maskPointerMove(e);scheduleDraw();e.preventDefault();return;}
    if(lensPress&&lensPress.ring){lensRingMove(framePt(e));e.preventDefault();return;}
    if(!dragging){
      if(currentTab==='mask')maskHover(e);
      else if(currentTab==='heal')healHover(e);
      else if(currentTab==='adjust'&&lensMode&&lensReady())lensHover(e);
      else if(canvasEl&&lensTapActive()&&!wbPick)lensHoverRing(e);
      else if(canvasEl&&cropActive())cropHover(e);
      else if(splitView&&canvasEl){
        const r=canvasEl.getBoundingClientRect();
        if(e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom){
          if(splitHit(framePt(e),false))canvasEl.style.cursor='ew-resize'; else idleCursor();
        }
      }
      return;
    }
    if(!panLive){
      if(holdPeek||Math.hypot(e.clientX-pressX,e.clientY-pressY)<3)return;
      clearTimeout(holdTimer);
      if(viewMode()&&view.z===1){lensPress=null;return;}     // the whole frame shows: nothing to move
      panLive=true; lensPress=null; beginDraft();
    }
    panBy(e.clientX-lastX, e.clientY-lastY);
    lastX=e.clientX;lastY=e.clientY;
  }
  function onMouseUp(){
    if(cropDrag){cropEnd(false);return;}
    endHold();
    if(splitDrag){splitDrag=false;return;}
    if(healDragging){healDragging=false;healPointerUp(false);}
    if(lensPainting){lensPainting=false;lensPointerUp(false);}
    if(maskDragging){maskPointerUp(false);maskDragging=false;endDraft();renderMaskUI();}
    if(lensPress)lensPressEnd(false);
    if(dragging)endDraft();
    dragging=false; panLive=false;
    idleCursor();}
  function onWheel(e){
    e.preventDefault();hideHint();
    const rect=canvasEl.getBoundingClientRect();
    const factor=e.deltaY<0?1.09:0.92;
    beginDraft();
    zoomAround(e.clientX-rect.left,e.clientY-rect.top,factor);
    scheduleDraw();
    clearTimeout(wheelIdle);
    wheelIdle=setTimeout(endDraft,180);
  }

  // ── Touch ──
  function dist(t){const dx=t[0].clientX-t[1].clientX,dy=t[0].clientY-t[1].clientY;return Math.sqrt(dx*dx+dy*dy);}
  function midOf(t){return {x:(t[0].clientX+t[1].clientX)/2,y:(t[0].clientY+t[1].clientY)/2};}
  let lastMid=null;
  function onTouchStart(e){
    // A second finger turns any one-finger action into a pinch rather than
    // fighting it; a stroke being painted is dropped, not kept half-done
    if(e.touches.length>1){
      if(maskDragging){maskPointerUp(true);maskDragging=false;}
      if(healDragging){healDragging=false;healPointerUp(true);}
      if(lensPainting){lensPainting=false;lensPointerUp(true);}
      if(lensPress)lensPressEnd(true);
      if(cropDrag)cropEnd(true);
      endHold();
      splitDrag=false;
    }
    if(e.touches.length===1){
      const t=e.touches[0], f=framePt(t);
      if(splitHit(f,true)){splitDrag=true;e.preventDefault();return;}
      if(currentTab==='adjust'&&lensMode&&lensReady()){
        if(lensPointerDown(t)===true)lensPainting=true;
        scheduleOverlay(); e.preventDefault(); return;
      }
      if(currentTab==='adjust'&&pointPick){pickPointAt(f);e.preventDefault();return;}
      if(currentTab==='adjust'&&wbPick){pickNeutralAt(f);e.preventDefault();return;}
      if(cropPress(f,true)){e.preventDefault();return;}
      if(currentTab==='heal'){
        if(healPointerDown(t,true)===true)healDragging=true;
        scheduleOverlay(); e.preventDefault(); return;
      }
      if(currentTab==='mask'){
        if(maskPointerActive()&&maskPointerDown(t,true)===true){maskDragging=true;beginDraft();}
        scheduleDraw(); e.preventDefault(); return;
      }
      if(lensPressStart(f)){e.preventDefault();return;}
      // one finger moves the photo, once it has moved (see pressX)
      hideHint();
      holdToPeek();
      dragging=true; panLive=false; pressX=lastX=t.clientX; pressY=lastY=t.clientY;
      e.preventDefault(); return;
    }
    beginDraft();
    hideHint();
    if(e.touches.length===2){dragging=false;panLive=false;pinchDist=dist(e.touches);lastMid=midOf(e.touches);}
    e.preventDefault();
  }
  function onTouchMove(e){
    if(cropDrag&&e.touches.length===1){cropMove(framePt(e.touches[0]));e.preventDefault();return;}
    if(splitDrag&&e.touches.length===1){setSplitFrom(framePt(e.touches[0]));e.preventDefault();return;}
    if(healDragging&&e.touches.length===1){healPointerMove(e.touches[0]);e.preventDefault();return;}
    if(lensPainting&&e.touches.length===1){lensPointerMove(e.touches[0]);e.preventDefault();return;}
    if(maskDragging&&e.touches.length===1){maskPointerMove(e.touches[0]);scheduleDraw();e.preventDefault();return;}
    if(lensPress&&lensPress.ring&&e.touches.length===1){lensRingMove(framePt(e.touches[0]));e.preventDefault();return;}
    if(e.touches.length===1&&dragging){
      const t=e.touches[0];
      if(!panLive){
        if(holdPeek||Math.hypot(t.clientX-pressX,t.clientY-pressY)<8){e.preventDefault();return;}
        clearTimeout(holdTimer);
        if(viewMode()&&view.z===1){lensPress=null;e.preventDefault();return;}
        panLive=true; lensPress=null; beginDraft();
      }
      panBy(t.clientX-lastX, t.clientY-lastY);
      lastX=t.clientX;lastY=t.clientY;
    }
    if(e.touches.length===2&&pinchDist!==null){
      const nd=dist(e.touches), m=midOf(e.touches);
      const rect=canvasEl.getBoundingClientRect();
      zoomAround(m.x-rect.left,m.y-rect.top,nd/pinchDist);
      // two fingers moving together pan, as they do everywhere else on a phone
      if(lastMid)panBy(m.x-lastMid.x,m.y-lastMid.y);
      pinchDist=nd; lastMid=m; scheduleDraw();
    }
    e.preventDefault();
  }
  function onTouchEnd(e){
    if(e.touches.length<2){pinchDist=null;lastMid=null;}
    if(e.touches.length===0){
      splitDrag=false;
      if(cropDrag)cropEnd(e.type==='touchcancel');
      endHold();
      if(healDragging){healDragging=false;healPointerUp(false);}
      if(lensPainting){lensPainting=false;lensPointerUp(false);}
      healCursor=null; lensCursor=null;
      if(maskDragging){maskPointerUp(true);maskDragging=false;renderMaskUI();}
      if(lensPress)lensPressEnd(e.type==='touchcancel');
      dragging=false;panLive=false;endDraft();
    }}

  // Save whatever is on screen now as a reusable look
  window.feSaveLook=function(){
    const input=document.getElementById('fe-look-name');
    const row=document.getElementById('fe-save-row');
    if(row&&row.style.display==='none'){
      row.style.display='';
      if(input){input.value='';input.focus();}
      return;
    }
    const name=(input&&input.value||'').trim().slice(0,18);
    if(!name){flash('Give the look a name');return;}
    const v=effective(edits);
    const adj={};
    ADJUSTMENTS.forEach(a=>{
      if(a.group==='geometry')return;                 // a look never reshapes a photo
      if(a.def!=null){if(v[a.key]!==a.def)adj[a.key]=Math.round(v[a.key]);return;}
      if(v[a.key])adj[a.key]=Math.round(v[a.key]);
    });
    if(v.monoAmount>=0.999)adj.mono=1;
    const look={id:'my_'+Date.now(),name,adj,custom:true};
    if(edits.curve&&!curveIsIdentity(edits.curve))look.curve=JSON.parse(JSON.stringify(edits.curve));
    if(v.mix)look.mix=JSON.parse(JSON.stringify(v.mix));
    // grading: the photo's own if it has one, otherwise the look's at its strength
    if(gradeIsActive(edits.grade))look.grade=JSON.parse(JSON.stringify(edits.grade));
    else if(v.grades&&v.grades.length){
      const g=JSON.parse(JSON.stringify(v.grades[0].g)), k=v.grades[0].k;
      GRADE_REGIONS.forEach(r=>{if(g[r]){g[r].s=Math.round((g[r].s||0)*k);g[r].l=Math.round((g[r].l||0)*k);}});
      look.grade=g;
    }
    customLooks.push(look);
    saveCustomLooks();
    // The saved look now reproduces this image, so switch to it cleanly
    edits=blankEdits();
    edits.look=customLooks[customLooks.length-1].id;
    if(queue[queueIdx])queue[queueIdx].edits=edits;
    if(row)row.style.display='none';
    buildLookStrip(); syncEditUI(); scheduleDraw();
    flash('Saved "'+name+'"');
  };
  window.feCancelSaveLook=function(){
    const row=document.getElementById('fe-save-row');
    if(row)row.style.display='none';
  };
  window.feDeleteLook=function(id){
    const i=customLooks.findIndex(l=>l.id===id);
    if(i<0)return;
    const name=customLooks[i].name;
    customLooks.splice(i,1);
    saveCustomLooks();
    if(edits.look===id){edits.look='original';}
    buildLookStrip(); syncEditUI(); scheduleDraw();
    flash('Deleted "'+name+'"');
  };

  function syncLuxRow(){
    const row=document.querySelector('.fe-lux-row');
    if(row)row.classList.toggle('changed',(edits.lux||0)!==0);
  }

  window.feResetOne=function(key){
    if(key.indexOf('mx-')===0){pushHistory();window.feSetMix(key.slice(3),0);syncMixUI();return;}
    // a mask's own sliders: its adjustments go back to 0 and its opacity to 100
    if(key.indexOf('ma-')===0||key==='mp-opacity'){
      const s=document.getElementById('slider-'+key);
      if(!s)return;
      pushHistory();
      s.value=key==='mp-opacity'?100:0;
      s.dispatchEvent(new Event('input',{bubbles:true}));
      return;
    }
    if(key.indexOf('mp-')===0)return;   // a mask's shape has no one default to go back to
    if(key.indexOf('gr-')===0){
      pushHistory();
      const k=key.slice(3), g=edits.grade;
      if(g){
        if(k==='region')g[gradeRegion]={h:0,s:0,l:0};
        else if(k==='blend')g.blend=50; else if(k==='balance')g.balance=0;
        else if(g[gradeRegion])g[gradeRegion][k]=0;
      }
      syncGradeUI(); syncSectionState(); scheduleDraw(); return;
    }
    if(key.indexOf('ln-')===0){
      const k=key.slice(3);
      if(k==='brush'){window.feLensBrush(35);syncLensUI();return;}
      if(!edits.lens)return;
      pushHistory(); edits.lens[k]=k==='amount'?50:30;
      syncLensUI(); scheduleDraw(); return;
    }
    if(key.indexOf('pt-')===0){
      const p=curPoints()[pointSel]; if(!p)return;
      pushHistory(); const k=key.slice(3); p[k]=k==='range'?50:0;
      syncPointUI(); syncSectionState(); scheduleDraw(); return;
    }
    pushHistory();
    const a=ADJ_BY_KEY[key], dv=a?adjDef(a):0;
    edits[key]=dv;
    const s=document.getElementById('slider-'+key);
    if(s)s.value=dv;
    if(a)syncSlider(key,dv,a.min,a.max,dv);
    syncEditUI();
    scheduleDraw();
  };

  // ── Touch ────────────────────────────────────
  const COARSE = (window.matchMedia && window.matchMedia('(pointer:coarse)').matches);
  function haptic(ms){try{if(navigator.vibrate)navigator.vibrate(ms);}catch(e){}}

  // Native range inputs are a poor fit for finger editing: the whole -100..100
  // span is mapped across ~300px, so one pixel is nearly a whole unit and fine
  // adjustment is impossible. These take over pointer handling to add
  // drag-away-to-refine precision, a detent at zero, and a hit area that meets
  // the 48dp minimum. The input element is kept as the source of truth and for
  // keyboard access; we just write to it and fire its existing events.
  //
  // A finger moves the value from where it is, the way photo apps do: it never
  // jumps to where the finger lands, and the drag only starts once the finger
  // goes sideways, so a swipe up or down that starts on a slider scrolls the
  // panel instead of changing it. A mouse click still jumps to the point.
  // Every slider also gets − and + buttons for exact steps (held, they repeat
  // and speed up), and a double-tap puts it back to its default.
  function attachSliders(root){
    (root||document).querySelectorAll('.adj-track').forEach(track=>{
      if(track.dataset.wired)return;
      const input=track.querySelector('input[type=range]');
      if(!input)return;
      track.dataset.wired='1';
      const min=parseFloat(input.min), max=parseFloat(input.max);
      const step=parseFloat(input.step)||1;
      const bipolar=min<0;
      const detent=(max-min)*0.03;
      let acc=0, lastX=0, startY=0, startX=0, moved=false, inDetent=false;
      let precision=1, rect=null, live=false, touch=false, lastTap=0;
      addSteps(track,input,min,max,step,bipolar);

      const emit=(commit)=>{
        // The detent affects only what we emit, never the accumulator. Zeroing
        // acc would trap a slow drag at neutral forever, since each small
        // movement would be cancelled before it could add up. It also narrows
        // with precision, so fine mode can still make sub-detent adjustments.
        const width=detent*precision;
        let v=acc;
        if(bipolar&&Math.abs(v)<width){
          v=0;
          if(!inDetent){inDetent=true;haptic(8);}
        }else if(inDetent){inDetent=false;}
        v=Math.max(min,Math.min(max,v));
        v=Math.round(v/step)*step;
        if(String(v)!==input.value){
          input.value=v;
          input.dispatchEvent(new Event('input',{bubbles:true}));
        }
        if(commit)input.dispatchEvent(new Event('change',{bubbles:true}));
      };

      // the drag proper: an undo step, a fast low-resolution preview, a bigger thumb
      const begin=()=>{
        live=true;
        const hold=track.closest('[data-hold]');
        if(hold)holdPreview=hold.dataset.hold;
        // the input never sees this pointer (the track owns it), so its own
        // onpointerdown can't start the undo step: start it here
        window.feGestureStart();
        // Focus range shows its effect over the photo as it moves, and renders
        // only on letting go: a draft render would be wasted
        if(holdPreview!=='lensband')beginDraft();
        track.classList.add('dragging');
      };

      track.addEventListener('pointerdown',e=>{
        if(e.button&&e.button!==0)return;
        touch=e.pointerType==='touch';
        rect=track.getBoundingClientRect();   // cached: re-reading it each move forces layout
        startX=e.clientX; startY=e.clientY; lastX=e.clientX; moved=false;
        precision=1; inDetent=false; live=false;
        try{track.setPointerCapture(e.pointerId);}catch(_){}
        if(touch){
          // nothing changes yet: this may be the start of a scroll
          acc=parseFloat(input.value)||0;
          return;
        }
        e.preventDefault();
        try{input.focus({preventScroll:true});}catch(_){input.focus();}
        begin();
        // A click jumps to the clicked point, as a desktop slider does
        acc=min+(Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width)))*(max-min);
        emit(false);
      });

      track.addEventListener('pointermove',e=>{
        if(!track.hasPointerCapture||!track.hasPointerCapture(e.pointerId))return;
        if(!live){
          const ax=Math.abs(e.clientX-startX), ay=Math.abs(e.clientY-startY);
          // up or down first: a scroll, not an edit (the browser takes it from here)
          if(ay>8&&ay>ax){try{track.releasePointerCapture(e.pointerId);}catch(_){}return;}
          if(ax<6)return;
          begin();
          lastX=e.clientX;    // the few pixels it took to decide aren't added, so nothing jumps
          return;
        }
        e.preventDefault();
        const r=rect||track.getBoundingClientRect();
        const dx=e.clientX-lastX;
        lastX=e.clientX;
        if(Math.abs(e.clientX-startX)>4||Math.abs(e.clientY-startY)>4)moved=true;
        // The further the finger strays from the track, the finer the control
        const away=Math.abs(e.clientY-startY);
        precision = away<44 ? 1 : away<110 ? 0.3 : 0.1;
        track.classList.toggle('fine',precision<1);
        acc+=dx*((max-min)/Math.max(1,r.width))*precision;
        acc=Math.max(min,Math.min(max,acc));
        emit(false);
      });

      const end=e=>{
        if(track.hasPointerCapture&&track.hasPointerCapture(e.pointerId))
          track.releasePointerCapture(e.pointerId);
        rect=null;
        if(!live){
          // a finger that never went sideways: a tap. Two quick taps reset the slider.
          if(touch&&e.type==='pointerup'){
            const now=performance.now();
            if(now-lastTap<330){lastTap=0;resetControl(track);}
            else lastTap=now;
          }
          return;
        }
        live=false;
        track.classList.remove('dragging','fine');
        emit(true);
        window.feCommit();   // one drag, one undo step
        holdPreview=null;
        endDraft();          // back to full resolution, and refresh the histogram
        scheduleDraw();
      };
      track.addEventListener('pointerup',end);
      track.addEventListener('pointercancel',end);
      track.addEventListener('dblclick',e=>{if(!touch){e.preventDefault();resetControl(track);}});
      // keyboard: each arrow press is its own undo step
      input.addEventListener('keydown',e=>{if(/^(Arrow|Page|Home|End)/.test(e.key))window.feGestureStart();});
      input.addEventListener('change',()=>window.feCommit());
    });
  }

  // − and + either side of a slider: a tap moves it one step; held still, it
  // repeats and speeds up. Each press or hold is one undo step. They act when
  // the finger lifts (or once it has been held), so a swipe that starts on one
  // scrolls the panel instead.
  function addSteps(track,input,min,max,step,bipolar){
    if(track._steps)return;
    const label=input.getAttribute('aria-label')||'';
    const ICON={'-1':'<path d="M2.5 6h7"/>','1':'<path d="M2.5 6h7M6 2.5v7"/>'};
    const nudge=(dir,mult)=>{
      const cur=parseFloat(input.value)||0;
      let v=Math.max(min,Math.min(max,cur+dir*step*mult));
      v=+(Math.round(v/step)*step).toFixed(3);
      if(v===cur)return false;
      input.value=v;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      if(bipolar&&v===0)haptic(8);   // the same click a drag gives at zero
      return true;
    };
    const done=()=>{
      input.dispatchEvent(new Event('change',{bubbles:true}));
      window.feCommit();
    };
    const make=dir=>{
      const b=document.createElement('button');
      b.type='button';
      b.className='adj-step '+(dir<0?'adj-minus':'adj-plus');
      b.tabIndex=-1;                       // the slider itself takes the arrow keys
      b.setAttribute('aria-hidden','true');
      b.title=(dir<0?'Less ':'More ')+label.toLowerCase();
      b.innerHTML='<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">'+ICON[dir]+'</svg>';
      let timer=null, pid=null, sx=0, sy=0, held=false, t0=0;
      const stopTimer=()=>{clearTimeout(timer);timer=null;};
      const tick=()=>{
        const t=performance.now()-t0;
        // one step at a time at first, then two, then five, so a long reach is quick too
        const moved=nudge(dir,t>2400?5:t>1300?2:1);
        if(!moved){stopTimer();return;}
        timer=setTimeout(tick,t>650?45:90);
      };
      const finish=()=>{
        stopTimer();
        b.classList.remove('pressing');
        if(held){held=false;done();endDraft();scheduleDraw();}
        pid=null;
      };
      b.addEventListener('pointerdown',e=>{
        if(e.button&&e.button!==0)return;
        pid=e.pointerId; sx=e.clientX; sy=e.clientY; held=false;
        try{b.setPointerCapture(e.pointerId);}catch(_){}
        b.classList.add('pressing');
        stopTimer();
        timer=setTimeout(()=>{
          held=true; t0=performance.now();
          window.feGestureStart(); beginDraft(); haptic(6);
          tick();
        },360);
      });
      b.addEventListener('pointermove',e=>{
        if(e.pointerId!==pid||held)return;
        if(Math.abs(e.clientX-sx)>10||Math.abs(e.clientY-sy)>10){stopTimer();b.classList.remove('pressing');pid=null;}
      });
      b.addEventListener('pointerup',e=>{
        if(e.pointerId!==pid)return;
        if(held){finish();return;}
        stopTimer(); b.classList.remove('pressing'); pid=null;
        window.feGestureStart();
        if(nudge(dir,1))haptic(5);
        done();
      });
      b.addEventListener('pointercancel',finish);
      b.addEventListener('contextmenu',e=>e.preventDefault());   // a long press is a hold, not a menu
      return b;
    };
    const minus=make(-1), plus=make(1);
    track.before(minus);
    track.after(plus);
    track._steps=[minus,plus];
    syncSteps(track,parseFloat(input.value)||0,min,max);
  }
  // dim − at the bottom of the range and + at the top
  function syncSteps(track,val,min,max){
    if(!track||!track._steps)return;
    track._steps[0].classList.toggle('at-limit',val<=min);
    track._steps[1].classList.toggle('at-limit',val>=max);
  }

  // Put one control back to its default: a double-tap on its slider, or a long
  // press on its name
  function resetControl(from){
    const row=from.closest('.adj-row,.fe-lux-row,.fe-look-strength,.fe-geo-row');
    const el=row&&row.querySelector('[data-reset-key]');
    if(!el)return;
    const k=el.getAttribute('data-reset-key');
    if(k.indexOf('mp-')===0&&k!=='mp-opacity')return;   // see feResetOne
    haptic(22);
    if(k==='straighten'){
      window.feGestureStart();
      const s=document.getElementById('slider-straighten');
      if(s)s.value=0;
      window.feStraighten(0);
      window.feCommit();
      flash('Straighten reset');
    }else{
      window.feResetOne(k);
      const a=ADJ_BY_KEY[k];
      const lbl=el.textContent.trim()||k;
      flash((a?a.name:lbl)+' reset');
    }
  }

  // ── Reliable taps ──
  // Chrome on Android drops the click of a tap it spends stopping a fling,
  // and a quick flick of a slider was enough to start one: the next tap on a
  // section header or a button then did nothing. Buttons in the editor act
  // when the finger lifts instead, and the browser's own click, if it does
  // come, is swallowed so nothing happens twice.
  function initReliableTaps(){
    const root=document.getElementById('frame-overlay');
    if(!root||root.dataset.taps)return;
    root.dataset.taps='1';
    // Safari only shows :active (the buttons' press) where something listens for touches
    root.addEventListener('touchstart',()=>{},{passive:true});
    let down=null, swallow=null;
    root.addEventListener('pointerdown',e=>{
      down=null;
      if(e.pointerType!=='touch')return;
      const b=e.target.closest&&e.target.closest('button');
      if(!b||b.disabled||!root.contains(b)||b.closest('.adj-track'))return;
      down={b,t:e.target,x:e.clientX,y:e.clientY,at:performance.now(),id:e.pointerId};
    },true);
    root.addEventListener('pointercancel',()=>{down=null;},true);
    root.addEventListener('pointerup',e=>{
      const d=down; down=null;
      if(!d||e.pointerId!==d.id||d.b.disabled)return;
      if(Math.hypot(e.clientX-d.x,e.clientY-d.y)>12||performance.now()-d.at>700)return;
      const under=document.elementFromPoint(e.clientX,e.clientY);
      if(!under||!d.b.contains(under))return;
      // the button may rebuild itself when clicked (the Pick button does), so
      // the late native click is recognised by where and when, not by element
      swallow={x:e.clientX,y:e.clientY,until:performance.now()+700};
      // click what was pressed (a delete × inside a chip has its own action),
      // climbing out of an icon: SVG elements have no click()
      let t=d.b.contains(d.t)?d.t:d.b;
      while(t&&t!==d.b&&!(t instanceof HTMLElement))t=t.parentNode;
      (t||d.b).click();
    },true);
    root.addEventListener('click',e=>{
      if(!e.isTrusted||!swallow)return;
      if(performance.now()<swallow.until&&Math.hypot(e.clientX-swallow.x,e.clientY-swallow.y)<24){
        e.stopPropagation();e.preventDefault();
      }
      swallow=null;
    },true);
  }

  // Long-press a label to reset that one control. Replaces double-click, which
  // does not fire reliably on Android.
  function attachLongPressReset(root){
    (root||document).querySelectorAll('[data-reset-key]').forEach(el=>{
      if(el.dataset.lpWired)return;
      el.dataset.lpWired='1';
      let timer=null, sx=0, sy=0;
      const cancel=()=>{clearTimeout(timer);timer=null;el.classList.remove('holding');};
      el.addEventListener('pointerdown',e=>{
        sx=e.clientX;sy=e.clientY;
        el.classList.add('holding');
        timer=setTimeout(()=>{cancel();resetControl(el);},480);
      });
      el.addEventListener('pointermove',e=>{
        if(timer&&(Math.abs(e.clientX-sx)>8||Math.abs(e.clientY-sy)>8))cancel();
      });
      ['pointerup','pointercancel','pointerleave'].forEach(ev=>el.addEventListener(ev,cancel));
    });
  }

  // ── Viewport changes ──
  // Rotating the device or the Android URL bar collapsing changes the stage
  // size. Without this the canvas keeps its old dimensions and the crop drifts.
  let resizeTimer=null;
  function onViewportResize(){
    if(!imgEl||!canvasEl)return;
    clearTimeout(resizeTimer);
    resizeTimer=setTimeout(()=>{
      sizePane();
      const oldW=dispW;
      buildCanvas();
      if(oldW>0&&dispW>0){
        const k=dispW/oldW;      // frame aspect is preserved, so one factor does it
        scale*=k; cx*=k; cy*=k;
        minScale=minScaleFor();
        if(scale<minScale)scale=minScale;
        clamp(); syncZoomUI();
      }else{
        resetView();
      }
      if(!SIDEWAYS.matches)applyPaneH(paneH,false);      // the height it has upright waits for it
      buildLookStrip();
      draw();
    },150);
  }

  // ── Keyboard ──
  function onKey(e){
    const overlay=document.getElementById('frame-overlay');
    if(!overlay||!overlay.classList.contains('open'))return;
    const tag=(e.target&&e.target.tagName||'').toLowerCase();
    const mod=e.ctrlKey||e.metaKey;
    if(mod&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?window.feRedo():window.feUndo();return;}
    if(mod&&e.key.toLowerCase()==='y'){e.preventDefault();window.feRedo();return;}
    if(mod&&!e.shiftKey&&!e.altKey&&!(tag==='textarea'||(tag==='input'&&e.target.type!=='range'))&&!String(window.getSelection())){
      if(e.key.toLowerCase()==='c'){e.preventDefault();window.feCopyEdits();return;}
      if(e.key.toLowerCase()==='v'){e.preventDefault();window.fePasteEdits();return;}
    }
    if(mod)return;      // the browser's own shortcuts
    if(e.key==='Escape'&&!document.getElementById('fe-edits-menu').hidden){e.preventDefault();window.feEditsMenu(false);return;}
    if(tag==='input'||tag==='textarea'||tag==='select')return;
    switch(e.key){
      case 'Escape':
        e.preventDefault();
        // Back out one level at a time. Escape used to close the whole editor,
        // so pressing it to leave a mask threw away every edit on the photo.
        if(eyedropMode){eyedropMode=false;renderMaskUI();scheduleDraw();break;}
        if(wbPick){window.feWbPick();break;}
        if(pointPick){pointPick=false;syncPointUI();idleCursor();break;}
        if(lensMode){window.feLensMode(lensMode);break;}
        if(fixMode){window.feFixMode(fixMode);break;}
        if(currentTab==='mask'&&activeMaskId){window.feSelectMask(activeMaskId);break;}
        if(currentTab==='heal'&&activeSpotId){activeSpotId=null;syncHealUI();scheduleOverlay();break;}
        if(splitView){window.feToggleSplit();break;}
        window.frameSkipAll(); break;
      case 'Enter':  e.preventDefault(); window.frameConfirm(); break;
      case '1': window.feSetTab('frame'); break;
      case '2': window.feSetTab('look'); break;
      case '3': window.feSetTab('adjust'); break;
      case '4': window.feSetTab('heal'); break;
      case '5': window.feSetTab('mask'); break;
      case 'y': case 'Y': window.feToggleSplit(); break;
      case '/': if(currentTab==='heal'){e.preventDefault();window.feHealAnother();} break;
      case 'h': case 'H': if(currentTab==='heal')window.feHealToggleSpots(); break;
      case '[': case ']':
        if(currentTab==='heal'){
          healSize=Math.max(1,Math.min(100,healSize+(e.key===']'?5:-5)));
          syncHealUI(); scheduleOverlay();
        } break;
      case ' ':
        if(currentTab==='heal'||currentTab==='mask'){e.preventDefault();
          if(!spaceHeld){spaceHeld=true;if(canvasEl)canvasEl.style.cursor='grab';}}
        break;
      case 'o': if(currentTab==='mask')window.feToggleMaskOverlay(); break;
      case 'O': if(currentTab==='mask'){
          const order=['tint','onblack','mask'];
          window.feSetOverlayStyle(order[(order.indexOf(maskOverlayStyle)+1)%order.length]);
          flash({tint:'Red tint',onblack:'Photo on black',mask:'Mask only'}[maskOverlayStyle]);
        } break;
      case 'Delete': case 'Backspace':
        if(currentTab==='mask'&&activeMaskId){e.preventDefault();window.feDeleteMask(activeMaskId);}
        else if(currentTab==='heal'&&activeSpotId){e.preventDefault();window.feHealDelete();}
        break;
      case '\\': e.preventDefault(); window.feTogglePanel(); break;
      case 'a': case 'A': window.feAuto(); break;
      case 'r': case 'R': window.feRotate90(e.shiftKey?-1:1); break;
      case 'ArrowLeft':  e.preventDefault(); panBy(e.shiftKey?-20:-4,0); break;
      case 'ArrowRight': e.preventDefault(); panBy(e.shiftKey? 20: 4,0); break;
      case 'ArrowUp':    e.preventDefault(); panBy(0,e.shiftKey?-20:-4); break;
      case 'ArrowDown':  e.preventDefault(); panBy(0,e.shiftKey? 20: 4); break;
      case '+': case '=': zoomAround(dispW/2,dispH/2,1.12); scheduleDraw(); break;
      case '-': case '_': zoomAround(dispW/2,dispH/2,0.89); scheduleDraw(); break;
      case '0': window.feZoomFit(); break;
    }
  }

  // ── Attach events ──
  const wire=()=>{
    canvasEl=document.getElementById('frame-canvas');
    canvasEl.style.cursor='grab';
    canvasEl.addEventListener('mousedown',onMouseDown);
    window.addEventListener('mousemove',onMouseMove);
    window.addEventListener('mouseup',onMouseUp);
    canvasEl.addEventListener('wheel',onWheel,{passive:false});
    canvasEl.addEventListener('touchstart',onTouchStart,{passive:false});
    canvasEl.addEventListener('touchmove',onTouchMove,{passive:false});
    canvasEl.addEventListener('touchend',onTouchEnd);
    canvasEl.addEventListener('touchcancel',onTouchEnd);
    // An interrupted gesture (call, notification, app switch) must not strand
    // the preview in draft quality
    window.addEventListener('blur',endDraft);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)endDraft();});
    window.addEventListener('keydown',onKey);
    window.addEventListener('keyup',e=>{if(e.key===' '&&spaceHeld){spaceHeld=false;if(canvasEl&&currentTab==='heal')canvasEl.style.cursor='crosshair';}});
    window.addEventListener('blur',()=>{spaceHeld=false;});
    window.addEventListener('resize',onViewportResize);
    window.addEventListener('orientationchange',onViewportResize);
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',wire); else wire();

  // ── Apply: render high-res crop ──
  let exporting=false;
  window.frameConfirm=function(){
    // one press, one export: a Remove still finishing used to leave room for
    // a second press to export the same photo twice
    if(exporting)return;
    // opened again and left just as it was: the finished picture still stands
    if(queue[queueIdx]&&queue[queueIdx].asWas&&!photoTouched()){window.frameSkipCurrent();return;}
    // an AI fill is waited for, but its download can take minutes, so that is a
    // choice. Without it the spot is saved as what it shows meanwhile
    const late=fills.here?[]:fillsOf(queue[queueIdx]);
    if(late.length){
      if(Date.now()-fills.warned>20000){
        fills.warned=Date.now();
        flash('The AI fill is still downloading. Wait for it, or press Apply again to save the photo as you see it.',7000);
        return;
      }
      late.forEach(j=>{const w=j.now();if(w){fillSkip(j.item,j.key);fillBack(w.spots[w.i]);}});
    }
    exporting=true;
    if(queue[queueIdx]){queue[queueIdx].geo=geoSnapshot();queue[queueIdx].edits=edits;}
    // Flash the canvas shell to give feedback
    const shell=document.getElementById('frame-canvas-outer');
    shell.style.transition='opacity .12s';
    shell.style.opacity='0.5';
    setTimeout(()=>{shell.style.opacity='1';},200);

    // Export resolution comes from how much of the SOURCE the crop covers, not
    // from how big the preview happens to be. Deriving it from dispW made output
    // depend on window size, device and orientation: rotating 4:3 to 3:4 shrank
    // the preview, and the exported file shrank with it.
    // scale is CSS px per source px, so the frame spans dispW/scale source px.
    const srcW=(scale>0)?dispW/scale:dispW;
    const srcH=(scale>0)?dispH/scale:dispH;
    const LONG_EDGE_CAP=2400;
    const longest=Math.max(srcW,srcH);
    const k=longest>LONG_EDGE_CAP ? LONG_EDGE_CAP/longest : 1;   // never upscale past the source
    const targetW=Math.max(1,Math.round(srcW*k));
    const targetH=Math.max(1,Math.round(srcH*k));
    const item=queue[queueIdx], sf=targetW/dispW;
    const pending=item&&item._healCache&&[...item._healCache.values()].some(e=>!e.ready), filling=!!item&&fillsOf(item).length>0;
    if(pending)flash('Finishing Remove\u2026');
    // a photo with lens blur on but not yet analysed (Apply to all) is
    // analysed now rather than exported without it
    const needLens=!!(edits.lens&&edits.lens.on&&item&&!(item._lens&&item._lens.ready));
    // and an outline still being drawn is waited for
    const outlining=!!(item&&item._lensObj&&[...item._lensObj.values()].some(e=>e.p));
    if(needLens||outlining)flash('Finishing lens blur\u2026');
    const lensDone=(needLens?lensEnsure(item).catch(()=>null):Promise.resolve())
      .then(()=>lensObjSettled(item,edits.lens)).catch(()=>null);
    // selections still being made are waited for too, and things tapped to be
    // removed. One that can't be made stops here: saving the photo without
    // that mask's edits, and not a word, would be worse
    const sel=selSettled(item,edits.masks), taps=healTaps.some(t=>t.item===item);
    if(sel.busy)flash('Finishing the selection\u2026',60000); else if(taps||filling)flash('Finishing Remove\u2026',60000);
    Promise.all([healDone(item),lensDone,sel.done]).then(r=>{
    if(r[2]){
      exporting=false;
      flash('Couldn\u2019t select the '+r[2]+' \u2014 press Apply to try again, or delete that mask',5000);
      if(currentTab==='mask')syncSelUI();
      return;
    }
    if(sel.busy||taps||filling)flash('Saving\u2026');
    try{
    const off=document.createElement('canvas');
    off.width=targetW; off.height=targetH;
    const sc=off.getContext('2d',RF);
    sc.imageSmoothingQuality='high';
    // the photo developed at exactly the export's pixel density
    renderPhoto(sc,targetW,targetH,Object.assign(devPlacement(sf,scale*sf),{once:true}),effective(edits),edits.masks,null);
    // full-size developed copies are only needed once
    dropFrames();
    if(item&&item._devCache)item._devCache.clear();
    lensCacheA=lensCacheB=lensCacheP=null;
    snapForget();
    if(item)item._healImg=null;
    off.toBlob(blob=>{
      const reader=new FileReader();
      reader.onload=ev=>{
        const framedFile=new File([blob],queue[queueIdx].file.name,{type:'image/jpeg'});
        framedFile._fromEditor=true;          // uploaded as it is (see uploadPostPhoto)
        // what it was made from goes along, for changing the edits later
        results.push({dataUrl:ev.target.result,file:framedFile,
          orig:{file:item.file,edits:withLook(JSON.parse(JSON.stringify(item.edits))),geo:item.geo}});
        URL.revokeObjectURL(queue[queueIdx].url);
        nextOrFinish();
      };
      reader.readAsDataURL(blob);
    },'image/jpeg',0.92);
    }catch(err){exporting=false;flash('Could not save this photo \u2014 try again');}
    });
  };

  // ── Skip current ──
  window.frameSkipCurrent=function(){
    const item=queue[queueIdx];
    const reader=new FileReader();
    reader.onload=ev=>{
      results.push({dataUrl:ev.target.result,file:item.file});
      URL.revokeObjectURL(item.url);
      nextOrFinish();
    };
    reader.readAsDataURL(item.file);
  };

  // ── Close / skip all ──
  window.frameSkipAll=function(){
    const again=queue[queueIdx]&&queue[queueIdx].again;
    if(photoTouched()&&!confirm(again?'Close the editor? The photo stays as it was, without the changes you just made.':'Close the editor? Your edits to this photo will be lost.'))return;
    // Closing the editor is a dismissal, not a result
    cancelled=true;
    const remaining=queue.slice(queueIdx);
    let loaded=0;
    if(!remaining.length){finalizeFramed();return;}
    remaining.forEach(item=>{
      const reader=new FileReader();
      reader.onload=ev=>{
        results.push({dataUrl:ev.target.result,file:item.file});
        URL.revokeObjectURL(item.url);
        loaded++;
        if(loaded===remaining.length)finalizeFramed();
      };
      reader.readAsDataURL(item.file);
    });
  };

  function nextOrFinish(){
    if(queueIdx+1<queue.length){
      // Slide transition
      const shell=document.getElementById('frame-canvas-outer');
      shell.style.transition='opacity .18s,transform .18s';
      shell.style.opacity='0';shell.style.transform='translateX(18px)';
      setTimeout(()=>{
        shell.style.opacity='1';shell.style.transform='none';
        loadQueueItem(queueIdx+1);
      },180);
    } else {
      finalizeFramed();
    }
  }

  function finalizeFramed(){
    exporting=false;
    clearTimeout(keepT); if(keepOn){keepOn=false;window.ttlKeep.end();}
    closeEditor();
    // If we're editing a specific slot, route results there instead of appending.
    // The cancelled flag lets a caller distinguish "closed the editor" from
    // "finished"; for post photos, closing still means add-them-unframed, which
    // is what the close button has always promised.
    if(window._frameEditorSlotCallback){
      window._frameEditorSlotCallback(results,cancelled);
    } else {
      window.addFramedPhotos(results,cancelled);
    }
  }

  function closeEditor(){
    dropFrames();
    if(COARSE&&!fills.busy)aiRoomClose(ai.fill);          // elsewhere it goes once it has stood idle
    const overlay=document.getElementById('frame-overlay');
    overlay.style.animation='none';
    overlay.style.opacity='0';
    overlay.style.transition='opacity .22s';
    setTimeout(()=>{overlay.classList.remove('open');overlay.style.opacity='';overlay.style.transition='';},220);
  }

})();
