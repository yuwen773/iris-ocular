import { chromium } from "file:///D:/Work/code/eye-diagnosis/web/node_modules/playwright-core/index.mjs"
import { mkdirSync } from "node:fs"
const OUT = "D:/Work/code/eye-diagnosis/Iris-DS00-design-handoff/Iris-DS02-Independent-Review/ds02-20261130T154722Z-2c84cba0/evidence/screenshots"
mkdirSync(OUT,{recursive:true})
const PAGE = "file:///C:/Users/yuwen/AppData/Local/Temp/ds02-review-1796059862/DS02/candidate/index.html"
const EXE = "C:/Users/yuwen/AppData/Local/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-win64/chrome-headless-shell.exe"
const browser = await chromium.launch({ executablePath: EXE })
const results = { viewports:{}, themeDrift:[], smallText:[], touch:[], admin:[], errors:[] }
for (const vw of [390,768,1440,1920]) {
  const page = await browser.newPage({ viewport:{width:vw,height:900}, deviceScaleFactor:1 })
  const rec = { vw }
  for (const theme of ["light","dark"]) {
    await page.goto(PAGE + "?theme=" + theme, { waitUntil:"load" })
    await page.waitForTimeout(250)
    const m = await page.evaluate(() => {
      const de = document.documentElement
      const canvas = getComputedStyle(de).getPropertyValue("--iris-canvas").trim()
      const bg = getComputedStyle(document.body).backgroundColor
      // overflow offenders
      const off=[]; 
      for (const el of document.querySelectorAll("body *")) {
        const r = el.getBoundingClientRect()
        if (r.width>0 && r.right > de.clientWidth + 1.5) off.push({tag:el.tagName,cls:(el.className||"").toString().slice(0,40),right:Math.round(r.right)})
      }
      // small text
      const small=[]
      for (const el of document.querySelectorAll("body *")) {
        if (!el.textContent || !el.textContent.trim()) continue
        if (el.children.length) continue
        const fs = parseFloat(getComputedStyle(el).fontSize)
        if (fs>0 && fs<11) small.push({fs,cls:(el.className||"").toString().slice(0,40),t:el.textContent.trim().slice(0,24)})
      }
      const box = {}
      for (const id of ["h-foundation","h-type","h-status","h-components","h-isolation"]) {
        const e=document.getElementById(id); if(e){const r=e.getBoundingClientRect(); box[id]=[Math.round(r.x),Math.round(r.y+scrollY)]}
      }
      const touch=[]
      for (const el of document.querySelectorAll("button,[role=button],a[href]")) {
        const r=el.getBoundingClientRect(); if(r.width>0&&r.height>0){
          if(r.width<44||r.height<44) touch.push({w:Math.round(r.width),h:Math.round(r.height),cls:(el.className||"").toString().slice(0,30),t:(el.textContent||"").trim().slice(0,16)})
        }
      }
      const adm = document.querySelector(".is-admin")
      let adminBrand=null
      if (adm) adminBrand=getComputedStyle(adm).getPropertyValue("--admin-primary").trim()
      return { canvas, bg, scrollW:de.scrollWidth, clientW:de.clientWidth, overflowH: de.scrollHeight,
               offenders: off.slice(0,8), small: small.slice(0,8), box, touch: touch.slice(0,8), adminBrand }
    })
    rec[theme]=m
    await page.screenshot({ path:`${OUT}/indep-${theme}-${vw}-full.png`, fullPage:true })
  }
  // drift: compare light vs dark boxes
  for (const k of Object.keys(rec.light.box)) {
    const a=rec.light.box[k], b=rec.dark.box[k]
    if (a && b && (Math.abs(a[0]-b[0])>1 || Math.abs(a[1]-b[1])>1)) results.themeDrift.push({vw,k,a,b})
  }
  results.viewports[vw]=rec
  await page.close()
}
await browser.close()
// summarize
const summary={}
for (const [vw,rec] of Object.entries(results.viewports)) {
  summary[vw]={ light:{canvas:rec.light.canvas,bg:rec.light.bg,scrollW:rec.light.scrollW,clientW:rec.light.clientW,offenders:rec.light.offenders.length,small:rec.light.small,touch:rec.light.touch.length},
                dark:{canvas:rec.dark.canvas,bg:rec.dark.bg,scrollW:rec.dark.scrollW,clientW:rec.dark.clientW,offenders:rec.dark.offenders.length,small:rec.dark.small,touch:rec.dark.touch.length,adminBrand:rec.dark.adminBrand||rec.light.adminBrand} }
}
console.log(JSON.stringify({summary,themeDrift:results.themeDrift},null,1))
