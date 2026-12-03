import re,csv,sys,math
W=r"C:/Users/yuwen/AppData/Local/Temp/ds02-review-1796059862/DS02"

def lin(c):
    c=c/255
    return c/12.92 if c<=0.04045 else ((c+0.055)/1.055)**2.4
def L(hexs):
    h=hexs.lstrip('#')
    r,g,b=int(h[0:2],16),int(h[2:4],16),int(h[4:6],16)
    return 0.2126*lin(r)+0.7152*lin(g)+0.0722*lin(b)
def ratio(a,b):
    la,lb=L(a),L(b)
    hi,lo=max(la,lb),min(la,lb)
    return (hi+0.05)/(lo+0.05)

rows=list(csv.DictReader(open(W+"/evidence/contrast-results.csv",encoding="utf-8")))
print("rows:",len(rows))
bad=[]
maxd=0
for r in rows:
    if not r["fg_hex"].startswith("#") or not r["bg_hex"].startswith("#"): 
        bad.append((r["context"],r["foreground"],r["background"],"nonhex",r["fg_hex"],r["bg_hex"])); continue
    mine=round(ratio(r["fg_hex"],r["bg_hex"]),2)
    theirs=float(r["ratio"])
    d=abs(mine-theirs); maxd=max(maxd,d)
    if d>0.05: bad.append((r["context"],r["foreground"],r["background"],theirs,mine))
print("arithmetic max delta:",round(maxd,4),"mismatches>0.05:",len(bad))
for b in bad[:10]: print("  ",b)

# independent resolution of tokens
css=open(W+"/tokens.next.css",encoding="utf-8").read()
css=re.sub(r"/\*[\s\S]*?\*/","",css)
def blocks(text):
    out=[];depth=0;buf="";sel=""
    i=0
    while i<len(text):
        ch=text[i]
        if ch=="{":
            if depth==0: sel=buf.strip(); buf=""
            depth+=1
        elif ch=="}":
            depth-=1
            if depth==0: out.append((sel,buf)); buf=""
        else:
            buf+=ch
        i+=1
    return out
bl=list(blocks(css))
decl={}
for sel,body in bl:
    if "{" in body: continue
    m={}
    for dm in re.finditer(r"(--[A-Za-z0-9-]+)\s*:\s*([^;]+);",body):
        m[dm.group(1)]=dm.group(2).strip()
    decl[sel.strip()]=m
def getctx(selectors):
    d={}
    for s in selectors:
        if s in decl: d.update(decl[s])
    return d
root=getctx([":root"])
dark=dict(root); dark.update(getctx(["html.dark"]))
sheet=dict(root); sheet.update(getctx([".is-sheet"]))
darksheet=dict(sheet); darksheet.update(getctx(["html.dark .is-sheet"]))
def resolve(ctx,name,depth=0):
    if depth>20: raise Exception("cycle "+name)
    v=ctx.get(name)
    if v is None: return None
    v=v.strip()
    m=re.fullmatch(r"var\(\s*(--[A-Za-z0-9-]+)\s*(?:,(.*))?\)",v)
    if m:
        r=resolve(ctx,m.group(1),depth+1)
        return r if r is not None else (m.group(2) or "").strip()
    return v
def tohex(v):
    v=v.strip()
    if v.startswith("#"): 
        return v.lower()
    m=re.fullmatch(r"rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?\s*\)",v)
    if m:
        r,g,b=[float(m.group(i)) for i in (1,2,3)]
        a=float(m.group(4)) if m.group(4) else 1.0
        return "#%02x%02x%02x"%(round(r),round(g),round(b)),a
    return None

checks=[
 ("light","--iris-text-primary","--iris-surface"),
 ("light","--iris-text-primary","--iris-surface-3"),
 ("light","--iris-text-secondary","--iris-surface-3"),
 ("light","--iris-text-tertiary","--iris-surface-3"),
 ("light","--iris-text-tertiary","--iris-canvas"),
 ("dark","--iris-text-tertiary","--iris-surface-3"),
 ("dark","--iris-text-tertiary","--iris-surface"),
]
print("\n== independent key resolutions ==")
for ctxname,fg,bg in checks:
    ctx={"light":root,"dark":dark}[ctxname]
    f=tohex(resolve(ctx,fg)); b=tohex(resolve(ctx,bg))
    if isinstance(f,tuple) or isinstance(b,tuple):
        print(ctxname,fg,bg,"alpha:",f,b); continue
    print(f"{ctxname:6} {fg:26} on {bg:16} {f} {b} ratio={ratio(f,b):.2f}")
