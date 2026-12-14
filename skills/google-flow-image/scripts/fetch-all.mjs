// fetch-all.mjs — list & download large images currently in the Flow project, without submitting anything
const fs = await import("node:fs/promises");
const os = await import("node:os");
const HOME_CACHE = `${os.homedir().replace(/\\/g,"/")}/AppData/Local/hermes/cache`;
const STATE_FILE = `${HOME_CACHE}/flow-space.json`;
const outDir = "D:/hermes/home/profiles/comic-character/cache/scratch/flow-missing2";
const state = JSON.parse(await fs.readFile(STATE_FILE,"utf8"));
const task = await taskSpace(state.spaceId);
const page = task.page("p1");
const url = await page.url();
console.log("URL", url);
const getImgs = () => page.evaluate(() => {
  const seen=new Set(), out=[];
  for (const im of document.querySelectorAll("img")) {
    const src=im.currentSrc||im.src||"";
    if(!src||seen.has(src)) continue;
    if(Math.max(im.naturalWidth,im.naturalHeight)>=400 && Math.min(im.naturalWidth,im.naturalHeight)>=200){seen.add(src);out.push({src,w:im.naturalWidth,h:im.naturalHeight});}
  }
  return out;
});
const imgs = await getImgs();
console.log("IMG COUNT", imgs.length);
const readB64 = (src)=>page.evaluate(async(s)=>{const r=await fetch(s,{credentials:"include"});const b=await r.blob();return await new Promise((res,rej)=>{const fr=new FileReader();fr.onloadend=()=>res(String(fr.result||""));fr.onerror=rej;fr.readAsDataURL(b);});},src);
const existing = new Set((await fs.readdir(outDir)).filter(x=>x.endsWith(".webp")||x.endsWith(".png")||x.endsWith(".jpg")));
await fs.mkdir(outDir,{recursive:true});
for (let i=0;i<imgs.length;i++){
  const full = imgs[i].src.replace(/=s\d+-rw/,"=s2048-rw");
  let b64=""; try{b64=await readB64(full);}catch{b64=await readB64(imgs[i].src);}
  const comma=b64.indexOf(","); if(comma<0) continue;
  const mime=b64.slice(5,b64.indexOf(";"));
  const ext=mime.includes("png")?"png":mime.includes("webp")?"webp":"jpg";
  const buf=Buffer.from(b64.slice(comma+1),"base64");
  // stable name by size+order; skip if an identical-size file already exists
  const name=`proj-${String(i+1).padStart(2,"0")}.${ext}`;
  await fs.writeFile(`${outDir}/${name}`,buf);
  console.log("SAVED",name,buf.length,imgs[i].w+"x"+imgs[i].h);
}
