(function(){
"use strict";
var APP_TITLE="Transmission Crew Field Audit Checklist";
var LS_KEY="ta.v1";
var ITEMS={},ORDER=[];
SECTIONS.forEach(function(s){s.items.forEach(function(it){var o={id:it[0],text:it[1],cite:it[2]||"",prac:it[3]||"",sec:s.id,secHeading:s.heading};ITEMS[o.id]=o;ORDER.push(o.id);});});
var TOTAL=ORDER.length;
var HEADER_FIELDS=[["date","Date","date"],["project","Project / job","text"],["location","Location","text"],["circuit","Circuit and voltage","text"],["foreman","Crew foreman","text"],["auditor","Auditor","text"],["weather","Weather","text"],["host","Host utility","text"]];

/* ---------- storage ---------- */
var memStore=null;
function todayISO(){var d=new Date();return d.getFullYear()+"-"+("0"+(d.getMonth()+1)).slice(-2)+"-"+("0"+d.getDate()).slice(-2);}
function uid(){return "a"+Date.now().toString(36)+Math.random().toString(36).slice(2,6);}
function newAudit(carry){
  var h={};HEADER_FIELDS.forEach(function(f){h[f[0]]="";});
  h.date=todayISO();
  if(carry){h.auditor=carry.auditor||"";h.host=carry.host||"";}
  return {id:uid(),created:Date.now(),updated:Date.now(),header:h,results:{},notes:{},photos:{},comments:"",final:false,completedAt:null};
}
function load(){
  var s=null;
  try{s=JSON.parse(localStorage.getItem(LS_KEY)||"null");}catch(e){s=null;}
  if(!s||!s.audits||!s.currentId||!s.audits[s.currentId]){
    var a=newAudit();s={currentId:a.id,audits:{}};s.audits[a.id]=a;
  }
  Object.keys(s.audits).forEach(function(id){if(!s.audits[id].photos)s.audits[id].photos={};});
  return s;
}
var store=load();
var saveTimer=null;
function persist(){
  try{localStorage.setItem(LS_KEY,JSON.stringify(store));setSaved("Saved "+new Date().toLocaleTimeString([],{hour:"numeric",minute:"2-digit"}));return true;}
  catch(e){setSaved("Not saved!");toast("Could not save. Storage may be full or blocked.");return false;}
}
function scheduleSave(){clearTimeout(saveTimer);cur().updated=Date.now();saveTimer=setTimeout(persist,250);}
function saveNow(){clearTimeout(saveTimer);cur().updated=Date.now();persist();}
function setSaved(t){var e=document.getElementById("saved");if(e)e.textContent=t;}
function cur(){return store.audits[store.currentId];}
function hasData(a){
  if(Object.keys(a.results).length)return true;
  if(Object.keys(a.notes).some(function(k){return a.notes[k];}))return true;
  if(a.comments)return true;
  if(auditPhotoCount(a))return true;
  return ["project","location","circuit","foreman","weather"].some(function(k){return a.header[k];});
}
function photoCount(a,itemId){return (a.photos&&a.photos[itemId]&&a.photos[itemId].length)||0;}
function auditPhotoCount(a){
  if(!a||!a.photos)return 0;
  var n=0;Object.keys(a.photos).forEach(function(k){n+=(a.photos[k]||[]).length;});
  return n;
}



/* ---------- photos (IndexedDB + compress) ---------- */
var DB_NAME="ta-photos-v1",DB_STORE="photos",MAX_PHOTOS=12,MAX_EDGE=1600,JPEG_Q=0.75;
var dbp=null,photoCache={};
function photoKey(auditId,itemId,pid){return auditId+"|"+itemId+"|"+pid;}
function itemKey(auditId,itemId){return auditId+"|"+itemId;}
function newPhotoId(){return "p"+Date.now().toString(36)+Math.random().toString(36).slice(2,6);}
function idb(){
  if(dbp)return dbp;
  dbp=new Promise(function(res,rej){
    try{
      var r=indexedDB.open(DB_NAME,1);
      r.onupgradeneeded=function(){
        var db=r.result;
        if(!db.objectStoreNames.contains(DB_STORE)){
          var st=db.createObjectStore(DB_STORE,{keyPath:"key"});
          st.createIndex("auditId","auditId",{unique:false});
          st.createIndex("itemKey","itemKey",{unique:false});
        }
      };
      r.onsuccess=function(){res(r.result);};
      r.onerror=function(){rej(r.error||new Error("IndexedDB open failed"));};
    }catch(e){rej(e);}
  });
  return dbp;
}
function idbPut(rec){
  return idb().then(function(db){return new Promise(function(res,rej){
    var tx=db.transaction(DB_STORE,"readwrite");
    tx.objectStore(DB_STORE).put(rec);
    tx.oncomplete=function(){res();};
    tx.onerror=function(){rej(tx.error);};
  });});
}
function idbGet(key){
  return idb().then(function(db){return new Promise(function(res,rej){
    var req=db.transaction(DB_STORE,"readonly").objectStore(DB_STORE).get(key);
    req.onsuccess=function(){res(req.result||null);};
    req.onerror=function(){rej(req.error);};
  });});
}
function idbDeleteKey(key){
  return idb().then(function(db){return new Promise(function(res,rej){
    var tx=db.transaction(DB_STORE,"readwrite");
    tx.objectStore(DB_STORE).delete(key);
    tx.oncomplete=function(){res();};
    tx.onerror=function(){rej(tx.error);};
  });});
}
function idbDeleteAudit(auditId){
  return idb().then(function(db){return new Promise(function(res,rej){
    var tx=db.transaction(DB_STORE,"readwrite");
    var st=tx.objectStore(DB_STORE);
    var req=st.index("auditId").openCursor(IDBKeyRange.only(auditId));
    req.onsuccess=function(){var c=req.result;if(c){c.delete();c.continue();}};
    tx.oncomplete=function(){res();};
    tx.onerror=function(){rej(tx.error);};
  });}).catch(function(){});
}
function cacheRec(rec){
  if(!rec)return null;
  if(!photoCache[rec.key]){
    photoCache[rec.key]={blob:rec.blob,w:rec.w,h:rec.h,url:URL.createObjectURL(rec.blob),auditId:rec.auditId,itemId:rec.itemId,pid:rec.pid,key:rec.key};
  }
  return photoCache[rec.key];
}
function evictPhoto(key){
  var c=photoCache[key];
  if(c&&c.url)try{URL.revokeObjectURL(c.url);}catch(e){}
  delete photoCache[key];
}
function evictAudit(auditId){
  Object.keys(photoCache).forEach(function(k){if(photoCache[k].auditId===auditId)evictPhoto(k);});
}
function getPhoto(auditId,itemId,pid){
  var key=photoKey(auditId,itemId,pid);
  if(photoCache[key])return Promise.resolve(photoCache[key]);
  return idbGet(key).then(function(rec){return rec?cacheRec(rec):null;});
}
function loadPhotosForReport(a){
  var jobs=[];
  Object.keys(a.photos||{}).forEach(function(itemId){
    (a.photos[itemId]||[]).forEach(function(pid){
      jobs.push(getPhoto(a.id,itemId,pid).then(function(c){return c?Object.assign({itemId:itemId,pid:pid},c):null;}));
    });
  });
  return Promise.all(jobs).then(function(rows){
    var map={};
    rows.forEach(function(r){if(!r)return;if(!map[r.itemId])map[r.itemId]=[];map[r.itemId].push(r);});
    return map;
  });
}
function canvasToJpeg(canvas){
  return new Promise(function(res,rej){
    canvas.toBlob(function(blob){if(!blob)return rej(new Error("compress failed"));res({blob:blob,w:canvas.width,h:canvas.height});},"image/jpeg",JPEG_Q);
  });
}
function drawScaled(srcW,srcH,draw){
  var scale=Math.min(1,MAX_EDGE/Math.max(srcW,srcH));
  var cw=Math.max(1,Math.round(srcW*scale)),ch=Math.max(1,Math.round(srcH*scale));
  var canvas=document.createElement("canvas");
  canvas.width=cw;canvas.height=ch;
  var ctx=canvas.getContext("2d");
  ctx.fillStyle="#fff";ctx.fillRect(0,0,cw,ch);
  draw(ctx,cw,ch);
  return canvasToJpeg(canvas);
}
function compressFile(file){
  var opts={imageOrientation:"from-image"};
  if(typeof createImageBitmap==="function"){
    return createImageBitmap(file,opts).catch(function(){return createImageBitmap(file);}).then(function(bmp){
      return drawScaled(bmp.width,bmp.height,function(ctx,cw,ch){ctx.drawImage(bmp,0,0,cw,ch);if(bmp.close)bmp.close();});
    }).catch(function(){return compressViaImg(file);});
  }
  return compressViaImg(file);
}
function compressViaImg(file){
  return new Promise(function(res,rej){
    var url=URL.createObjectURL(file),img=new Image();
    img.onload=function(){
      URL.revokeObjectURL(url);
      drawScaled(img.naturalWidth||img.width,img.naturalHeight||img.height,function(ctx,cw,ch){ctx.drawImage(img,0,0,cw,ch);}).then(res,rej);
    };
    img.onerror=function(){URL.revokeObjectURL(url);rej(new Error("Couldn't read that picture"));};
    img.src=url;
  });
}
function addPhotos(itemId,files){
  var a=cur();
  if(!a.photos)a.photos={};
  var have=photoCount(a,itemId);
  var list=Array.prototype.slice.call(files||[]).filter(Boolean);
  if(!list.length)return Promise.resolve();
  if(have+list.length>MAX_PHOTOS){
    list=list.slice(0,Math.max(0,MAX_PHOTOS-have));
    toast("You can attach up to "+MAX_PHOTOS+" photos on one item.");
    if(!list.length)return Promise.resolve();
  }
  setSaved("Saving photos\u2026");
  var added=0;
  var chain=list.reduce(function(p,file){
    return p.then(function(){return compressFile(file);}).then(function(c){
      var pid=newPhotoId();
      var rec={key:photoKey(a.id,itemId,pid),auditId:a.id,itemId:itemId,itemKey:itemKey(a.id,itemId),pid:pid,blob:c.blob,w:c.w,h:c.h,created:Date.now()};
      return idbPut(rec).then(function(){
        cacheRec(rec);
        if(!a.photos[itemId])a.photos[itemId]=[];
        a.photos[itemId].push(pid);
        added++;
      });
    }).catch(function(){toast("Couldn't add that photo. Try another picture.");});
  },Promise.resolve());
  return chain.then(function(){
    if(added){saveNow();render(true);toast(added===1?"Photo added":added+" photos added");}
    else setSaved("Saved");
  }).catch(function(){toast("Photos couldn't be saved on this device.");});
}
function deletePhoto(itemId,pid){
  var a=cur();
  var key=photoKey(a.id,itemId,pid);
  evictPhoto(key);
  if(a.photos&&a.photos[itemId]){
    a.photos[itemId]=a.photos[itemId].filter(function(x){return x!==pid;});
    if(!a.photos[itemId].length)delete a.photos[itemId];
  }
  saveNow();
  return idbDeleteKey(key).catch(function(){}).then(function(){render(true);toast("Photo removed");});
}
function clearAuditPhotos(a){
  evictAudit(a.id);
  a.photos={};
  return idbDeleteAudit(a.id);
}
function blobDataURL(blob){
  return new Promise(function(res,rej){
    var r=new FileReader();
    r.onload=function(){res(r.result);};
    r.onerror=function(){rej(r.error);};
    r.readAsDataURL(blob);
  });
}
function blobBytes(blob){
  return blob.arrayBuffer?blob.arrayBuffer().then(function(ab){return new Uint8Array(ab);}):new Promise(function(res,rej){
    var r=new FileReader();
    r.onload=function(){res(new Uint8Array(r.result));};
    r.onerror=function(){rej(r.error);};
    r.readAsArrayBuffer(blob);
  });
}

/* ---------- scoring ---------- */
function stats(a){
  var pass=0,fail=0,na=0;
  ORDER.forEach(function(id){var r=a.results[id];if(r==="pass")pass++;else if(r==="fail")fail++;else if(r==="na")na++;});
  var scored=pass+fail;
  return {pass:pass,fail:fail,na:na,open:TOTAL-pass-fail-na,total:TOTAL,scored:scored,pct:scored?Math.round(100*pass/scored):null};
}
function scoreLine(st){
  if(st.pct===null)return "No items scored yet ("+st.open+" open, "+st.na+" N/A, "+st.total+" total)";
  return st.pct+"% compliant ("+st.pass+" pass, "+st.fail+" fail, "+st.na+" N/A, "+st.open+" not answered, of "+st.total+" items)";
}
function failedIds(a){return ORDER.filter(function(id){return a.results[id]==="fail";});}
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function fmtDate(iso){
  if(!iso)return "";var p=iso.split("-");if(p.length!==3)return iso;
  var d=new Date(+p[0],+p[1]-1,+p[2]);return isNaN(d)?iso:d.toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric"});
}
function auditTitle(a){return a.header.project||a.header.location||"Untitled audit";}
function refOf(it){return it.cite||(it.prac?it.prac:"");}

/* ---------- report builders ---------- */
function headerLines(a){
  var h=a.header,L=[];
  L.push("Date: "+(fmtDate(h.date)||"-"));
  if(h.project)L.push("Project/job: "+h.project);
  if(h.location)L.push("Location: "+h.location);
  if(h.circuit)L.push("Circuit/voltage: "+h.circuit);
  if(h.foreman)L.push("Crew foreman: "+h.foreman);
  if(h.auditor)L.push("Auditor: "+h.auditor);
  if(h.weather)L.push("Weather: "+h.weather);
  if(h.host)L.push("Host utility: "+h.host);
  return L;
}
function sectionTable(a){
  return SECTIONS.map(function(s){
    var p=0,f=0,n=0;s.items.forEach(function(it){var r=a.results[it[0]];if(r==="pass")p++;else if(r==="fail")f++;else if(r==="na")n++;});
    return {heading:s.heading,pass:p,fail:f,na:n,open:s.items.length-p-f-n,total:s.items.length};
  });
}
function notedNonFail(a){return ORDER.filter(function(id){return a.results[id]!=="fail"&&(a.notes[id]||photoCount(a,id));});}
function photoTag(a,id){var n=photoCount(a,id);return n?n+" photo"+(n===1?"":"s")+" in PDF":"";}
function reportText(a){
  var st=stats(a),L=[];
  L.push(APP_TITLE.toUpperCase());
  L.push(a.final?"Status: Completed":"Status: In progress");
  L.push("");
  headerLines(a).forEach(function(x){L.push(x);});
  L.push("");
  L.push("SCORE: "+scoreLine(st));
  L.push("");
  var f=failedIds(a);
  if(f.length){
    L.push("FAILED ITEMS / CORRECTIVE ACTIONS ("+f.length+")");
    f.forEach(function(id,i){
      var it=ITEMS[id];
      L.push((i+1)+". "+it.text);
      L.push("   Section: "+it.secHeading);
      if(refOf(it))L.push("   Ref: "+refOf(it));
      L.push("   Notes: "+(a.notes[id]||"(none)"));
      if(photoCount(a,id))L.push("   Photos: "+photoTag(a,id));
    });
  }else{
    L.push("FAILED ITEMS: none recorded");
  }
  var nn=notedNonFail(a);
  if(nn.length){
    L.push("");L.push("OTHER NOTES AND PHOTOS");
    nn.forEach(function(id){var it=ITEMS[id];var r=a.results[id];var extra=(a.notes[id]?a.notes[id]:"")+(photoCount(a,id)?(a.notes[id]?" ":"")+"("+photoTag(a,id)+")":"");L.push("- ["+(r?r.toUpperCase():"OPEN")+"] "+it.text+(extra?" -- "+extra:""));});
  }
  L.push("");L.push("BY SECTION (pass/fail/N-A/open)");
  sectionTable(a).forEach(function(r){L.push("- "+r.heading+": "+r.pass+"/"+r.fail+"/"+r.na+"/"+r.open);});
  if(a.comments){L.push("");L.push("OVERALL COMMENTS");L.push(a.comments);}
  L.push("");
  var pc=auditPhotoCount(a);
  if(pc){L.push("");L.push(pc+" photo"+(pc===1?"":"s")+" are included in the PDF and HTML reports.");}
  L.push("");
  L.push("Field aid only. Not a substitute for WSP or host-utility procedures or the text of OSHA 29 CFR 1926 Subpart V and 1910.269.");
  return L.join("\n");
}
function shortText(a,maxLen){
  maxLen=maxLen||1100;
  var st=stats(a),h=a.header,L=[];
  L.push("Transmission crew audit"+(h.project?": "+h.project:""));
  var l2=[fmtDate(h.date)];if(h.location)l2.push(h.location);L.push(l2.join(" | "));
  var l3=[];if(h.foreman)l3.push("Foreman: "+h.foreman);if(h.auditor)l3.push("Auditor: "+h.auditor);if(l3.length)L.push(l3.join(" | "));
  L.push("Score: "+(st.pct===null?"not scored":st.pct+"% ("+st.pass+" pass, "+st.fail+" fail, "+st.na+" N/A, "+st.open+" open)"));
  var f=failedIds(a);
  if(f.length){
    L.push("FAILED ("+f.length+"):");
    var shown=0,base=L.join("\n").length;
    for(var i=0;i<f.length;i++){
      var it=ITEMS[f[i]];var t=it.text;if(t.length>110)t=t.slice(0,107)+"...";
      var line="- "+t+(it.cite?" ["+it.cite+"]":"")+(a.notes[f[i]]?" Note: "+(a.notes[f[i]].length>80?a.notes[f[i]].slice(0,77)+"...":a.notes[f[i]]):"")+(photoCount(a,f[i])?" (photos in PDF)":"");
      if(base+line.length+40>maxLen){break;}
      L.push(line);base+=line.length+1;shown++;
    }
    if(shown<f.length)L.push("+"+(f.length-shown)+" more failed items (see full report)");
  }else L.push("No failed items.");
  var pc=auditPhotoCount(a);
  if(pc)L.push(pc+" photo"+(pc===1?"":"s")+" in the PDF report.");
  return L.join("\n");
}
function reportSubject(a){
  var st=stats(a);
  return "Transmission crew audit - "+auditTitle(a)+" - "+fmtDate(a.header.date)+(st.pct===null?"":" - "+st.pct+"%");
}
function reportHTML(a){
  return loadPhotosForReport(a).then(function(pmap){
    var jobs=[];
    Object.keys(pmap).forEach(function(id){
      pmap[id].forEach(function(ph){jobs.push(blobDataURL(ph.blob).then(function(u){ph.dataUrl=u;}));});
    });
    return Promise.all(jobs).then(function(){return pmap;});
  }).then(function(pmap){
    function imgs(id){
      var list=pmap[id]||[];
      if(!list.length)return "";
      return '<div class="photos">'+list.map(function(ph){return '<img src="'+ph.dataUrl+'" alt="Photo" width="'+ph.w+'" height="'+ph.h+'">';}).join("")+"</div>";
    }
    var st=stats(a),f=failedIds(a),h=a.header;
    var o=['<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>',esc(reportSubject(a)),'</title><style>body{font:15px/1.45 -apple-system,Helvetica,Arial,sans-serif;max-width:760px;margin:0 auto;padding:16px;color:#14202e}h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;border-bottom:2px solid #0f2a47;padding-bottom:4px;margin-top:24px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #cfd8e2;padding:6px 8px;text-align:left;font-size:14px;vertical-align:top}th{background:#eef2f7}.fi{border-left:4px solid #c0262d;background:#fbe1e2;padding:8px 12px;margin:0 0 10px}.score{font-size:30px;font-weight:800}.small{color:#5a6a7c;font-size:12px}.photos img{max-width:100%;height:auto;max-height:320px;border-radius:6px;margin:8px 8px 0 0;border:1px solid #cfd8e2}</style></head><body>'];
    o.push("<h1>"+esc(APP_TITLE)+"</h1><div class='small'>"+(a.final?"Completed":"In progress")+"</div>");
    o.push("<h2>Job information</h2><table>");
    HEADER_FIELDS.forEach(function(fd){var v=fd[0]==="date"?fmtDate(h.date):h[fd[0]];if(v)o.push("<tr><th>"+esc(fd[1])+"</th><td>"+esc(v)+"</td></tr>");});
    o.push("</table><h2>Score</h2><div class='score'>"+(st.pct===null?"Not scored":st.pct+"% compliant")+"</div><div>"+esc(scoreLine(st))+"</div>");
    o.push("<h2>Failed items / corrective actions ("+f.length+")</h2>");
    if(f.length){f.forEach(function(id,i){var it=ITEMS[id];o.push("<div class='fi'><b>"+(i+1)+". "+esc(it.text)+"</b><div class='small'>"+esc(it.secHeading)+(refOf(it)?" &middot; "+esc(refOf(it)):"")+"</div><div>Notes: "+esc(a.notes[id]||"(none)")+"</div>"+imgs(id)+"</div>");});}else o.push("<p>None recorded.</p>");
    var nn=notedNonFail(a);
    if(nn.length){o.push("<h2>Other notes and photos</h2>");nn.forEach(function(id){o.push("<div style='margin:0 0 14px'><b>"+esc((a.results[id]||"open").toUpperCase())+"</b> "+esc(ITEMS[id].text)+(a.notes[id]?"<div>"+esc(a.notes[id])+"</div>":"")+imgs(id)+"</div>");});}
    o.push("<h2>By section</h2><table><tr><th>Section</th><th>Pass</th><th>Fail</th><th>N/A</th><th>Open</th></tr>");
    sectionTable(a).forEach(function(r){o.push("<tr><td>"+esc(r.heading)+"</td><td>"+r.pass+"</td><td>"+r.fail+"</td><td>"+r.na+"</td><td>"+r.open+"</td></tr>");});
    o.push("</table>");
    if(a.comments)o.push("<h2>Overall comments</h2><p>"+esc(a.comments).replace(/\n/g,"<br>")+"</p>");
    o.push("<p class='small'>Field aid only. Not a substitute for WSP or host-utility procedures or the text of OSHA 29 CFR 1926 Subpart V and 1910.269.</p></body></html>");
    return o.join("");
  });
}

/* ---------- PDF writer (text + JPEG photos) ---------- */
var HW=[278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
function pdfClean(s){
  return String(s).replace(/[\u2013\u2014\u2212]/g,"-").replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"').replace(/\u2026/g,"...").replace(/\u2022/g,"-").replace(/\u00a0/g," ").replace(/[^\x09\x0a\x20-\x7e\u00a1-\u00ff]/g,"?").replace(/\t/g," ");
}
function cw(ch){var c=ch.charCodeAt(0);return (c>=32&&c<=126)?HW[c-32]:556;}
function tw(s,size,bold){var w=0;for(var i=0;i<s.length;i++)w+=cw(s[i]);return w*size/1000*(bold?1.06:1);}
function wrap(text,size,maxW,bold){
  var out=[];
  pdfClean(text).split("\n").forEach(function(para){
    if(!para.trim()){out.push("");return;}
    var words=para.split(" "),line="";
    words.forEach(function(w){
      while(tw(w,size,bold)>maxW){
        var k=w.length;while(k>1&&tw(w.slice(0,k),size,bold)>maxW)k--;
        if(line){out.push(line);line="";}
        out.push(w.slice(0,k));w=w.slice(k);
      }
      var t=line?line+" "+w:w;
      if(tw(t,size,bold)<=maxW)line=t;else{out.push(line);line=w;}
    });
    out.push(line);
  });
  return out;
}
function pdfEsc(s){return s.replace(/\\/g,"\\\\").replace(/\(/g,"\\(").replace(/\)/g,"\\)");}
function PdfBuf(){this.parts=[];this.len=0;}
PdfBuf.prototype.s=function(str){this.parts.push(str);this.len+=str.length;return this;};
PdfBuf.prototype.u=function(arr){this.parts.push(arr);this.len+=arr.length;return this;};
PdfBuf.prototype.toBlob=function(){
  var out=new Uint8Array(this.len),o=0;
  this.parts.forEach(function(p){
    if(typeof p==="string"){for(var i=0;i<p.length;i++)out[o++]=p.charCodeAt(i)&255;}
    else{out.set(p,o);o+=p.length;}
  });
  return new Blob([out],{type:"application/pdf"});
};
function buildPDF(a){
  return loadPhotosForReport(a).then(function(pmap){
    var jobs=[];
    Object.keys(pmap).forEach(function(id){pmap[id].forEach(function(ph){jobs.push(blobBytes(ph.blob).then(function(b){ph.bytes=b;}));});});
    return Promise.all(jobs).then(function(){return pmap;});
  }).then(function(pmap){
    var st=stats(a),f=failedIds(a),B=[],imgObjs=[];
    function add(text,o){o=o||{};o.text=text;B.push(o);}
    function addImgs(itemId){
      (pmap[itemId]||[]).forEach(function(ph){
        var ix=imgObjs.length;
        imgObjs.push(ph);
        B.push({img:ix,w:ph.w,h:ph.h});
      });
    }
    add(APP_TITLE,{size:15,bold:true,gapAfter:2});
    add(a.final?"Status: Completed":"Status: In progress",{size:9});
    add("Job information",{size:12,bold:true,gapBefore:10});
    headerLines(a).forEach(function(l){add(l,{size:10});});
    add("Score",{size:12,bold:true,gapBefore:10});
    add(st.pct===null?"Not scored":st.pct+"% compliant",{size:16,bold:true});
    add(scoreLine(st),{size:10});
    add("Failed items / corrective actions ("+f.length+")",{size:12,bold:true,gapBefore:10});
    if(!f.length)add("None recorded.",{size:10});
    f.forEach(function(id,i){
      var it=ITEMS[id];
      add((i+1)+". "+it.text,{size:10,bold:true,gapBefore:5});
      add(it.secHeading+(refOf(it)?"  |  "+refOf(it):""),{size:8.5,indent:14});
      add("Notes: "+(a.notes[id]||"(none)"),{size:10,indent:14});
      addImgs(id);
    });
    var nn=notedNonFail(a);
    if(nn.length){
      add("Other notes and photos",{size:12,bold:true,gapBefore:10});
      nn.forEach(function(id){
        add("["+(a.results[id]||"open").toUpperCase()+"] "+ITEMS[id].text,{size:9.5,bold:true,gapBefore:4});
        if(a.notes[id])add(a.notes[id],{size:10,indent:14});
        addImgs(id);
      });
    }
    add("By section (pass / fail / N/A / open)",{size:12,bold:true,gapBefore:10});
    sectionTable(a).forEach(function(r){add(r.heading+":  "+r.pass+" / "+r.fail+" / "+r.na+" / "+r.open,{size:10});});
    if(a.comments){add("Overall comments",{size:12,bold:true,gapBefore:10});add(a.comments,{size:10});}
    add("Field aid only. Not a substitute for WSP or host-utility procedures or the text of OSHA 29 CFR 1926 Subpart V and 1910.269.",{size:8,gapBefore:12});
    var W=612,H=792,M=54,maxW=W-2*M,maxIh=300,pages=[],pg=[],y=H-M;
    function newPage(){pages.push(pg);pg=[];y=H-M;}
    B.forEach(function(b){
      if(b.img!=null){
        var ph=imgObjs[b.img];
        var s=Math.min(maxW/(ph.w||1),maxIh/(ph.h||1),1);
        var dw=Math.max(24,(ph.w||100)*s),dh=Math.max(24,(ph.h||100)*s);
        if(y-dh-8<M+10)newPage();
        y-=8+dh;
        pg.push({img:b.img,x:M,y:y,dw:dw,dh:dh});
        return;
      }
      var size=b.size||10,lead=size*1.38,ind=b.indent||0;
      var lines=wrap(b.text,size,maxW-ind,b.bold);
      y-=(b.gapBefore||0);
      lines.forEach(function(l){
        if(y-lead<M+10)newPage();
        y-=lead;pg.push({x:M+ind,y:y,t:l,size:size,bold:!!b.bold});
      });
      y-=(b.gapAfter||0);
    });
    pages.push(pg);
    var buf=new PdfBuf(),offs=[];
    buf.s("%PDF-1.4\n");
    function objStart(n){offs[n]=buf.len;buf.s(n+" 0 obj\n");}
    function objEnd(){buf.s("\nendobj\n");}
    var nImg=imgObjs.length,imgBase=5;
    var pageBase=imgBase+nImg;
    var np=pages.length,kids=[];
    for(var i=0;i<np;i++)kids.push((pageBase+2*i)+" 0 R");
    objStart(1);buf.s("<< /Type /Catalog /Pages 2 0 R >>");objEnd();
    objStart(2);buf.s("<< /Type /Pages /Kids ["+kids.join(" ")+"] /Count "+np+" >>");objEnd();
    objStart(3);buf.s("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");objEnd();
    objStart(4);buf.s("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");objEnd();
    imgObjs.forEach(function(ph,i){
      var bytes=ph.bytes,num=imgBase+i;
      objStart(num);
      buf.s("<< /Type /XObject /Subtype /Image /Width "+ph.w+" /Height "+ph.h+" /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+bytes.length+" >>\nstream\n");
      buf.u(bytes);
      buf.s("\nendstream");
      objEnd();
    });
    pages.forEach(function(p,i){
      var used={};
      p.forEach(function(l){if(l.img!=null)used[l.img]=true;});
      var xo="";
      Object.keys(used).forEach(function(k){xo+="/Im"+k+" "+(imgBase+(+k))+" 0 R ";});
      var c="";
      p.forEach(function(l){
        if(l.img!=null){c+="q "+l.dw.toFixed(2)+" 0 0 "+l.dh.toFixed(2)+" "+l.x.toFixed(2)+" "+l.y.toFixed(2)+" cm /Im"+l.img+" Do Q\n";return;}
        if(!l.t)return;
        c+="BT /"+(l.bold?"F2":"F1")+" "+l.size+" Tf "+l.x.toFixed(2)+" "+l.y.toFixed(2)+" Td ("+pdfEsc(l.t)+") Tj ET\n";
      });
      var foot="Page "+(i+1)+" of "+np;
      c+="BT /F1 8 Tf "+(W/2-tw(foot,8)/2).toFixed(2)+" 28 Td ("+foot+") Tj ET\n";
      var pnum=pageBase+2*i,cnum=pnum+1;
      objStart(pnum);
      buf.s("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 "+W+" "+H+"] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << "+xo+">> >> /Contents "+cnum+" 0 R >>");
      objEnd();
      objStart(cnum);
      buf.s("<< /Length "+c.length+" >>\nstream\n"+c+"endstream");
      objEnd();
    });
    var n=pageBase+2*np,xr=buf.len;
    buf.s("xref\n0 "+n+"\n0000000000 65535 f \n");
    for(var k=1;k<n;k++)buf.s(("0000000000"+offs[k]).slice(-10)+" 00000 n \n");
    buf.s("trailer\n<< /Size "+n+" /Root 1 0 R >>\nstartxref\n"+xr+"\n%%EOF");
    return buf.toBlob();
  });
}

/* ---------- share ---------- */
function isIOS(){return /iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);}
function isAndroid(){return /Android/i.test(navigator.userAgent);}
function isStandalone(){return window.navigator.standalone===true||(window.matchMedia&&window.matchMedia("(display-mode: standalone)").matches);}
function appURL(){var u=location.href.split("#")[0].split("?")[0];return u.replace(/index\.html$/,"");}
function mailtoHref(subject,body){return "mailto:?subject="+encodeURIComponent(subject)+"&body="+encodeURIComponent(body);}
function smsHref(body){return (isAndroid()?"sms:?body=":"sms:&body=")+encodeURIComponent(body);}
function emailBodyFor(a){
  var full=reportText(a);
  if(encodeURIComponent(full).length<=6000)return full;
  return shortText(a,2200)+"\n\n(The full report is too long for an email link. Use Share PDF or Share HTML to send the complete report.)";
}
function fileName(a,ext){
  var base=(auditTitle(a)+" "+(a.header.date||"")).replace(/[^A-Za-z0-9]+/g,"-").replace(/^-|-$/g,"")||"audit";
  return "Transmission-Audit-"+base+"."+ext;
}
function download(blob,name){
  var u=URL.createObjectURL(blob),l=document.createElement("a");
  l.href=u;l.download=name;document.body.appendChild(l);l.click();
  setTimeout(function(){document.body.removeChild(l);URL.revokeObjectURL(u);},1500);
}
function copyText(t){
  if(navigator.clipboard&&navigator.clipboard.writeText)return navigator.clipboard.writeText(t).then(function(){return true;},function(){return legacyCopy(t);});
  return Promise.resolve(legacyCopy(t));
}
function legacyCopy(t){
  try{var ta=document.createElement("textarea");ta.value=t;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();var ok=document.execCommand("copy");document.body.removeChild(ta);return ok;}catch(e){return false;}
}
function shareErr(e,fallback){
  if(e&&e.name==="AbortError")return;
  if(fallback)fallback();else toast("Sharing failed: "+(e&&e.message?e.message:e));
}
function shareReportText(){
  var a=cur(),text=reportText(a);
  if(navigator.share){navigator.share({title:reportSubject(a),text:text}).catch(function(e){shareErr(e,function(){copyFallback(text);});});}
  else copyFallback(text);
}
function copyFallback(text){copyText(text).then(function(ok){toast(ok?"Sharing not available here. Report copied to clipboard.":"Sharing not available here. Use Email or Text.");});}
function shareFile(kind){
  var a=cur();
  toast("Preparing "+kind.toUpperCase()+"…");
  var ready=kind==="pdf"?buildPDF(a):reportHTML(a).then(function(html){return new Blob([html],{type:"text/html"});});
  ready.then(function(blob){
    var name=fileName(a,kind==="pdf"?"pdf":"html"),type=kind==="pdf"?"application/pdf":"text/html";
    var file=null;
    try{file=new File([blob],name,{type:type});}catch(e){file=null;}
    if(file&&navigator.canShare&&navigator.canShare({files:[file]})&&navigator.share){
      navigator.share({files:[file],title:reportSubject(a),text:shortText(a,600)}).catch(function(e){shareErr(e,function(){download(blob,name);});});
    }else{
      download(blob,name);toast("File sharing not supported here. The "+kind.toUpperCase()+" was downloaded instead.");
    }
  }).catch(function(){toast("Couldn't build the "+kind.toUpperCase()+" report.");});
}
function openLink(href){window.location.href=href;}
function shareAppLink(){
  var url=appURL(),text="Install the Transmission Crew Field Audit Checklist. On iPhone, open in Safari, tap Share, then Add to Home Screen.";
  if(navigator.share){navigator.share({title:APP_TITLE,text:text,url:url}).catch(function(e){shareErr(e,function(){copyText(url).then(function(){toast("Link copied");});});});}
  else copyText(url).then(function(ok){toast(ok?"Link copied":"Copy the link shown on this page");});
}
function appInviteText(){return "Transmission Crew Field Audit Checklist (works offline).\nOpen this link in Safari on iPhone, tap Share, then Add to Home Screen:\n"+appURL();}

/* ---------- UI ---------- */
var tab="audit",filter="all",openSecs={briefing:true},noteOpen={},bannerHidden=false;
try{bannerHidden=localStorage.getItem("ta.bannerHidden")==="1";}catch(e){}
var app=document.getElementById("app");
function toast(msg){
  var host=document.getElementById("toastHost");host.innerHTML="";
  var d=document.createElement("div");d.className="toast";d.textContent=msg;host.appendChild(d);
  setTimeout(function(){if(d.parentNode)d.parentNode.removeChild(d);},3500);
}
var TABS=[["audit","\u2611","Audit"],["report","\u2261","Report"],["history","\u21BA","History"],["share","\u21EA","Share"]];
function renderTabs(){
  document.getElementById("tabs").innerHTML=TABS.map(function(t){return '<button data-act="tab" data-v="'+t[0]+'" class="'+(tab===t[0]?"on":"")+'" aria-label="'+t[2]+'"><span class="ic">'+t[1]+'</span>'+t[2]+'</button>';}).join("");
}
function banner(){
  if(bannerHidden||isStandalone()||!isIOS())return "";
  return '<div class="banner noprint"><div>Install this app: tap the Share button in Safari, then <b>Add to Home Screen</b>.</div><button data-act="hidebanner">Hide</button></div>';
}
function scoreCard(a){
  var st=stats(a),tot=TOTAL;
  return '<div class="card"><div class="score"><span class="num" id="scoreNum">'+(st.pct===null?"--":st.pct+"%")+'</span><span class="muted" id="scoreSub">'+esc(st.pct===null?"compliant (no items scored)":"compliant")+'</span></div>'+
  '<div class="bar" id="scoreBar"><i class="p" style="width:'+(100*st.pass/tot)+'%"></i><i class="x" style="width:'+(100*st.fail/tot)+'%"></i><i class="n" style="width:'+(100*st.na/tot)+'%"></i></div>'+
  '<div class="muted" id="scoreCounts">'+st.pass+' pass &middot; '+st.fail+' fail &middot; '+st.na+' N/A &middot; '+st.open+' open</div></div>';
}
function updateStats(){
  var a=cur(),st=stats(a),tot=TOTAL;
  var n=document.getElementById("scoreNum");if(!n)return;
  n.textContent=st.pct===null?"--":st.pct+"%";
  document.getElementById("scoreSub").textContent=st.pct===null?"compliant (no items scored)":"compliant";
  var bar=document.getElementById("scoreBar").children;
  bar[0].style.width=(100*st.pass/tot)+"%";bar[1].style.width=(100*st.fail/tot)+"%";bar[2].style.width=(100*st.na/tot)+"%";
  document.getElementById("scoreCounts").innerHTML=st.pass+" pass &middot; "+st.fail+" fail &middot; "+st.na+" N/A &middot; "+st.open+" open";
  SECTIONS.forEach(function(s){
    var d=0;s.items.forEach(function(it){if(a.results[it[0]])d++;});
    var e=document.querySelector('[data-prog="'+s.id+'"]');if(e)e.textContent=d+"/"+s.items.length;
  });
}
function itemHTML(it,a){
  var r=a.results[it[0]]||"",note=a.notes[it[0]]||"",pc=photoCount(a,it[0]);
  var show=note||r==="fail"||noteOpen[it[0]];
  return '<div class="item s-'+r+'" data-id="'+it[0]+'"><p class="q">'+esc(it[1])+(pc?' <span class="photobadge">'+pc+' photo'+(pc===1?"":"s")+'</span>':'')+'</p>'+
  (it[2]?'<p class="cite">'+esc(it[2])+'</p>':'')+(it[3]?'<p class="prac">'+esc(it[3])+'</p>':'')+
  '<div class="seg">'+["pass","fail","na"].map(function(v){return '<button data-act="set" data-v="'+v+'" class="'+v+(r===v?" on":"")+'" aria-pressed="'+(r===v)+'">'+(v==="na"?"N/A":v==="pass"?"Pass":"Fail")+'</button>';}).join("")+'</div>'+
  '<div class="note-actions noprint"><button class="notebtn'+(show?" hidden":"")+'" data-act="note">+ Add note</button><button class="notebtn" data-act="addphoto">+ Add photo</button></div>'+
  '<textarea class="note'+(show?"":" hidden")+'" data-note="'+it[0]+'" placeholder="Notes" aria-label="Notes">'+esc(note)+'</textarea>'+
  '<div class="thumbs" data-thumbs="'+it[0]+'" data-candel="1"></div>'+
  '<input type="file" accept="image/*" multiple class="hidden" data-photo-input="'+it[0]+'" aria-label="Add photo"></div>';
}
function thumbsShell(itemId,canDelete){
  return '<div class="thumbs" data-thumbs="'+itemId+'" data-candel="'+(canDelete?"1":"0")+'"></div>';
}
function hydrateThumbs(){
  var a=cur();
  Array.prototype.forEach.call(document.querySelectorAll("[data-thumbs]"),function(host){
    var itemId=host.getAttribute("data-thumbs"),canDel=host.getAttribute("data-candel")==="1";
    var ids=(a.photos&&a.photos[itemId])||[];
    if(!ids.length){host.innerHTML="";return;}
    Promise.all(ids.map(function(pid){return getPhoto(a.id,itemId,pid).then(function(c){return {pid:pid,c:c};});})).then(function(rows){
      if(!host.isConnected)return;
      host.innerHTML=rows.filter(function(r){return r.c;}).map(function(r){
        return '<div class="thumb"><button type="button" class="thumbhit" data-act="viewphoto" data-item="'+itemId+'" data-pid="'+r.pid+'" aria-label="View photo"><img src="'+esc(r.c.url)+'" alt="Attached photo"></button>'+(canDel?'<button type="button" class="x" data-act="delphoto" data-item="'+itemId+'" data-pid="'+r.pid+'" aria-label="Remove photo">×</button>':'')+'</div>';
      }).join("");
    }).catch(function(){});
  });
}
function openLightbox(url){
  var box=document.getElementById("lightbox"),img=document.getElementById("lbimg");
  if(!box||!img)return;
  img.src=url;box.classList.remove("hidden");box.setAttribute("aria-hidden","false");
}
function closeLightbox(){
  var box=document.getElementById("lightbox"),img=document.getElementById("lbimg");
  if(!box)return;
  box.classList.add("hidden");box.setAttribute("aria-hidden","true");
  if(img)img.removeAttribute("src");
}
function auditView(){
  var a=cur(),h=a.header;
  var o=[banner()];
  o.push('<div class="card"><h2>Job information</h2><div class="grid2">'+HEADER_FIELDS.map(function(f){
    return '<div><label class="f" for="h_'+f[0]+'">'+f[1]+'</label><input id="h_'+f[0]+'" data-h="'+f[0]+'" type="'+f[2]+'" value="'+esc(h[f[0]])+'" autocomplete="off"'+(f[2]==="text"?' autocapitalize="words"':'')+'></div>';}).join("")+'</div></div>');
  o.push(scoreCard(a));
  var st=stats(a);
  o.push('<div class="chips noprint">'+[["all","All",st.total],["open","Open",st.open],["fail","Fail",st.fail],["pass","Pass",st.pass],["na","N/A",st.na]].map(function(c){return '<button class="chip'+(filter===c[0]?" on":"")+'" data-act="filter" data-v="'+c[0]+'">'+c[1]+" ("+c[2]+')</button>';}).join("")+
    '<button class="chip" data-act="expand">Expand all</button><button class="chip" data-act="collapse">Collapse all</button></div>');
  SECTIONS.forEach(function(s){
    var items=s.items.filter(function(it){var r=a.results[it[0]]||"";return filter==="all"||(filter==="open"?!r:r===filter);});
    if(!items.length)return;
    var done=0,pc=0;s.items.forEach(function(it){if(a.results[it[0]])done++;pc+=photoCount(a,it[0]);});
    var open=openSecs[s.id]||filter!=="all";
    o.push('<details class="sec" data-sec="'+s.id+'"'+(open?" open":"")+'><summary><span class="t">'+esc(s.heading)+'</span><span class="prog" data-prog="'+s.id+'">'+done+"/"+s.items.length+(pc?" · "+pc+" photo"+(pc===1?"":"s"):"")+'</span></summary>'+(s.intro?'<p class="intro">'+esc(s.intro)+'</p>':'')+items.map(function(it){return itemHTML(it,a);}).join("")+'</details>');
  });
  o.push('<div class="card noprint"><label class="f" for="comments">Overall comments</label><textarea id="comments" placeholder="Summary, stop-work issued, follow-up needed">'+esc(a.comments)+'</textarea>'+
    '<div class="row" style="margin-top:10px"><button class="primary" data-act="tab" data-v="report">View report</button><button class="danger" data-act="reset">Reset answers</button></div>'+
    '<p class="tiny">Reset clears answers, notes, photos and comments for this audit. The job information stays. Everything saves automatically on this device.</p></div>');
  return o.join("");
}
function reportView(){
  var a=cur(),st=stats(a),f=failedIds(a),o=[];
  o.push('<div class="card"><h2>'+esc(auditTitle(a))+' <span class="pill '+(a.final?"done":"draft")+'">'+(a.final?"Completed":"In progress")+'</span></h2><div class="muted">'+headerLines(a).map(esc).join("<br>")+'</div></div>');
  o.push(scoreCard(a));
  o.push('<div class="card fail-list"><h2>Corrective actions ('+f.length+')</h2>'+(f.length?f.map(function(id){var it=ITEMS[id];return '<div class="fi"><b>'+esc(it.text)+'</b><div class="tiny">'+esc(it.secHeading)+(refOf(it)?" &middot; "+esc(refOf(it)):"")+'</div><div>Notes: '+(a.notes[id]?esc(a.notes[id]):'<span class="muted">(none)</span>')+'</div>'+thumbsShell(id,false)+'</div>';}).join(""):'<p class="muted">No failed items recorded.</p>')+'</div>');
  var nn=notedNonFail(a);
  if(nn.length)o.push('<div class="card"><h2>Other notes and photos</h2>'+nn.map(function(id){return '<div class="fi" style="border-left-color:var(--line);background:transparent"><b>'+esc((a.results[id]||"open").toUpperCase())+'</b> '+esc(ITEMS[id].text)+(a.notes[id]?'<div class="muted">'+esc(a.notes[id])+'</div>':'')+thumbsShell(id,false)+'</div>';}).join("")+'</div>');
  o.push('<div class="card"><h2>By section</h2>'+sectionTable(a).map(function(r){return '<p style="margin:6px 0"><b>'+esc(r.heading)+'</b><br><span class="muted">'+r.pass+' pass &middot; '+r.fail+' fail &middot; '+r.na+' N/A &middot; '+r.open+' open</span></p>';}).join("")+'</div>');
  if(a.comments)o.push('<div class="card"><h2>Overall comments</h2><p style="white-space:pre-wrap">'+esc(a.comments)+'</p></div>');
  o.push('<div class="card noprint"><button class="primary block" data-act="complete">'+(a.final?"Reopen audit":"Mark audit completed")+'</button><button class="accent block" data-act="tab" data-v="share">Share this report</button><div class="row"><button data-act="print">Print</button><button data-act="newaudit">New audit</button></div></div>');
  return o.join("");
}
function historyView(){
  var list=Object.keys(store.audits).map(function(k){return store.audits[k];}).filter(function(a){return hasData(a)||a.id===store.currentId;}).sort(function(x,y){return y.updated-x.updated;});
  var o=['<div class="card"><h2>Saved audits</h2><p class="muted">Every audit saves automatically on this iPhone. Tap one to reopen it.</p><button class="primary block" data-act="newaudit">+ New audit</button></div>'];
  list.forEach(function(a){
    var st=stats(a);
    var pc=auditPhotoCount(a);
    o.push('<div class="card"><button class="hist" data-act="open" data-id="'+a.id+'"><span class="h1">'+esc(auditTitle(a))+(a.id===store.currentId?" (open now)":"")+'</span><br><span class="muted">'+esc(fmtDate(a.header.date))+(a.header.location?" &middot; "+esc(a.header.location):"")+'</span><br><span class="pill '+(a.final?"done":"draft")+'">'+(a.final?"Completed":"In progress")+'</span> <span class="muted">'+(st.pct===null?"not scored":st.pct+"% &middot; "+st.fail+" failed")+(pc?" &middot; "+pc+" photo"+(pc===1?"":"s"):"")+'</span></button><div class="row"><button data-act="open" data-id="'+a.id+'">Open</button><button class="danger" data-act="delete" data-id="'+a.id+'">Delete</button></div></div>');
  });
  o.push('<p class="tiny">Saved audits stay on this device only. Share a report to send a copy to someone else or keep your own.</p>');
  return o.join("");
}
function shareView(){
  var a=cur(),st=stats(a),canShare=!!navigator.share;
  var body=emailBodyFor(a),sms=shortText(a);
  var o=[];
  o.push('<div class="card"><h2>Share this audit</h2><p class="muted">'+esc(auditTitle(a))+' &middot; '+esc(st.pct===null?"not scored":st.pct+"% compliant, "+st.fail+" failed")+'</p>'+
    '<button class="accent block" data-act="share-text">'+(canShare?"Share report (any app)":"Copy report")+'</button>'+
    '<div class="row"><button data-act="share-pdf">Share PDF</button><button data-act="share-html">Share HTML file</button></div>'+
    '<h3>Quick send</h3><div class="row"><a class="btn" id="btnEmail" href="'+esc(mailtoHref(reportSubject(a),body))+'">Email</a><a class="btn" id="btnText" href="'+esc(smsHref(sms))+'">Text</a><button data-act="copy-report">Copy report</button></div>'+
    '<p class="tiny">Email and Text are text only. Photos are included when you share the PDF or HTML file.</p></div>');
  o.push('<div class="card"><h2>Share the app</h2><p class="muted">Send the install link so others can add this checklist to their phone.</p><div class="sharelink" id="applink">'+esc(appURL())+'</div>'+
    '<button class="accent block" data-act="share-app">Share the app link</button>'+
    '<div class="row"><a class="btn" id="btnAppEmail" href="'+esc(mailtoHref("Transmission crew audit checklist app",appInviteText()))+'">Email link</a><a class="btn" id="btnAppText" href="'+esc(smsHref(appInviteText()))+'">Text link</a><button data-act="copy-link">Copy link</button></div>'+
    '<h3>Install on iPhone</h3><ol class="muted" style="padding-left:20px;margin:0"><li>Open the link in Safari.</li><li>Tap the Share button.</li><li>Choose Add to Home Screen, then Add.</li></ol></div>');
  return o.join("");
}
function render(keepScroll){
  var y=window.scrollY;
  renderTabs();
  app.innerHTML=tab==="audit"?auditView():tab==="report"?reportView():tab==="history"?historyView():shareView();
  if(keepScroll)window.scrollTo(0,y);else window.scrollTo(0,0);
  if(tab==="audit"||tab==="report")hydrateThumbs();
}
function switchTab(t){tab=t;render(false);}

/* ---------- events ---------- */
function confirmIt(msg){try{return window.confirm(msg);}catch(e){return true;}}
document.addEventListener("click",function(ev){
  var el=ev.target.closest("[data-act]");if(!el)return;
  var act=el.getAttribute("data-act"),v=el.getAttribute("data-v"),a=cur();
  if(act==="tab"){switchTab(v);}
  else if(act==="set"){
    var item=el.closest(".item"),id=item.getAttribute("data-id");
    if(a.results[id]===v)delete a.results[id];else a.results[id]=v;
    var r=a.results[id]||"";
    item.className="item s-"+r;
    Array.prototype.forEach.call(item.querySelectorAll(".seg button"),function(b){var on=b.getAttribute("data-v")===r;b.classList.toggle("on",on);b.setAttribute("aria-pressed",on);});
    if(r==="fail"){var ta=item.querySelector("textarea");ta.classList.remove("hidden");item.querySelector(".notebtn").classList.add("hidden");}
    updateStats();scheduleSave();
  }
  else if(act==="note"){
    var it2=el.closest(".item"),id2=it2.getAttribute("data-id");noteOpen[id2]=true;
    el.classList.add("hidden");var t2=it2.querySelector("textarea");t2.classList.remove("hidden");t2.focus();
  }
  else if(act==="addphoto"){
    var it3=el.closest(".item");if(!it3)return;
    var inp=it3.querySelector("[data-photo-input]");if(inp)inp.click();
  }
  else if(act==="delphoto"){
    ev.preventDefault();ev.stopPropagation();
    deletePhoto(el.getAttribute("data-item"),el.getAttribute("data-pid"));
  }
  else if(act==="viewphoto"){
    ev.preventDefault();
    var a2=cur(),item=el.getAttribute("data-item"),pid=el.getAttribute("data-pid");
    getPhoto(a2.id,item,pid).then(function(c){if(c)openLightbox(c.url);});
  }
  else if(act==="closelb"){closeLightbox();}
  else if(act==="filter"){filter=v;render(false);}
  else if(act==="expand"){SECTIONS.forEach(function(s){openSecs[s.id]=true;});Array.prototype.forEach.call(document.querySelectorAll("details.sec"),function(d){d.open=true;});}
  else if(act==="collapse"){openSecs={};Array.prototype.forEach.call(document.querySelectorAll("details.sec"),function(d){d.open=false;});}
  else if(act==="hidebanner"){bannerHidden=true;try{localStorage.setItem("ta.bannerHidden","1");}catch(e){}render(true);}
  else if(act==="reset"){
    if(confirmIt("Clear all answers, notes, photos and comments for this audit? Job information stays.")){a.results={};a.notes={};a.comments="";a.final=false;a.completedAt=null;noteOpen={};clearAuditPhotos(a).then(function(){saveNow();render(true);toast("Answers and photos cleared");});}
  }
  else if(act==="complete"){a.final=!a.final;a.completedAt=a.final?Date.now():null;saveNow();render(true);toast(a.final?"Marked completed and saved to History":"Reopened");}
  else if(act==="print"){window.print();}
  else if(act==="newaudit"){
    saveNow();
    var na=newAudit(a.header);store.audits[na.id]=na;store.currentId=na.id;noteOpen={};filter="all";persist();tab="audit";render(false);toast("New audit started. The previous one is in History.");
  }
  else if(act==="open"){
    var id3=el.getAttribute("data-id");if(!store.audits[id3])return;
    saveNow();store.currentId=id3;noteOpen={};filter="all";persist();tab="audit";render(false);toast("Audit opened");
  }
  else if(act==="delete"){
    var id4=el.getAttribute("data-id"),d=store.audits[id4];if(!d)return;
    if(!confirmIt('Delete "'+auditTitle(d)+'" permanently?'))return;
    evictAudit(id4);idbDeleteAudit(id4);
    delete store.audits[id4];
    if(id4===store.currentId){var na2=newAudit(d.header);store.audits[na2.id]=na2;store.currentId=na2.id;}
    persist();render(true);
  }
  else if(act==="share-text"){shareReportText();}
  else if(act==="share-pdf"){shareFile("pdf");}
  else if(act==="share-html"){shareFile("html");}
  else if(act==="copy-report"){copyText(reportText(a)).then(function(ok){toast(ok?"Report copied":"Copy failed");});}
  else if(act==="share-app"){shareAppLink();}
  else if(act==="copy-link"){copyText(appURL()).then(function(ok){toast(ok?"Link copied":"Copy failed");});}
});
document.addEventListener("change",function(ev){
  var t=ev.target;
  if(t&&t.hasAttribute("data-photo-input")){
    var files=t.files?Array.prototype.slice.call(t.files):[];
    t.value="";
    addPhotos(t.getAttribute("data-photo-input"),files);
  }
});
document.addEventListener("input",function(ev){
  var t=ev.target,a=cur();
  if(t.hasAttribute("data-h")){a.header[t.getAttribute("data-h")]=t.value;scheduleSave();}
  else if(t.hasAttribute("data-note")){var id=t.getAttribute("data-note");if(t.value)a.notes[id]=t.value;else delete a.notes[id];scheduleSave();}
  else if(t.id==="comments"){a.comments=t.value;scheduleSave();}
});
document.addEventListener("keydown",function(ev){if(ev.key==="Escape")closeLightbox();});
document.addEventListener("toggle",function(ev){
  var d=ev.target;if(d&&d.classList&&d.classList.contains("sec")){openSecs[d.getAttribute("data-sec")]=d.open;}
},true);
document.addEventListener("visibilitychange",function(){if(document.visibilityState==="hidden")saveNow();});
window.addEventListener("pagehide",saveNow);

/* ---------- boot ---------- */
render(false);
persist();
if("serviceWorker" in navigator){
  window.addEventListener("load",function(){navigator.serviceWorker.register("sw.js",{updateViaCache:"none"}).then(function(r){r.update();document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible")r.update();});}).catch(function(){});});
  var hadCtl=!!navigator.serviceWorker.controller,reloaded=false;
  navigator.serviceWorker.addEventListener("controllerchange",function(){if(hadCtl&&!reloaded){reloaded=true;location.reload();}});
}
window.__TA={stats:stats,reportText:reportText,shortText:shortText,buildPDF:buildPDF,reportHTML:reportHTML,mailtoHref:mailtoHref,smsHref:smsHref,appURL:appURL,store:function(){return store;},ITEMS:ITEMS,TOTAL:TOTAL,compressFile:compressFile,addPhotos:addPhotos,loadPhotosForReport:loadPhotosForReport,auditPhotoCount:auditPhotoCount,photoCount:photoCount,MAX_EDGE:MAX_EDGE};
})();
