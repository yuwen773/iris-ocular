import { chromium } from "file:///D:/Work/code/eye-diagnosis/web/node_modules/playwright-core/index.mjs"
const PAGE="file:///C:/Users/yuwen/AppData/Local/Temp/ds02-review-1796059862/DS02/candidate/index.html"
const EXE="C:/Users/yuwen/AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe"
const b=await chromium.launch({executablePath:EXE})
const p=await b.newPage({viewport:{width:390,height:900}})
await p.goto(PAGE+"?theme=dark",{waitUntil:"load"}); await p.waitForTimeout(200)
const out=await p.evaluate(()=>{
  const de=document.documentElement, res=[]
  for(const el of document.querySelectorAll("body *")){
    const r=el.getBoundingClientRect()
    if(r.width>0 && r.right>de.clientWidth+1.5){
      // find scroll ancestor
      let a=el.parentElement, scrollable=null
      while(a){ const s=getComputedStyle(a); if(/(auto|scroll)/.test(s.overflowX)){scrollable=a.className||a.tagName;break} a=a.parentElement }
      res.push({tag:el.tagName,cls:(el.className||"").toString().slice(0,50),right:Math.round(r.right),w:Math.round(r.width),scrollable})
    }
  }
  return res
})
console.log(JSON.stringify(out,null,1))
await b.close()
