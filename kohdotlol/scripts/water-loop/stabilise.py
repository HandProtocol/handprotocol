import cv2, numpy as np, sys
src, a, b, h, name = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]), sys.argv[5]
cap=cv2.VideoCapture(src); fps=cap.get(cv2.CAP_PROP_FPS)
def grab(t0,t1):
    cap.set(cv2.CAP_PROP_POS_FRAMES, round(t0*fps)); out=[]
    for _ in range(round((t1-t0)*fps)):
        ok,f=cap.read()
        if not ok: break
        out.append(f)
    return out
ref=grab(h,h+1/fps)[0]; frames=grab(a,b)
sc=0.5
g=lambda f: cv2.GaussianBlur(cv2.cvtColor(cv2.resize(f,None,fx=sc,fy=sc),cv2.COLOR_BGR2GRAY),(5,5),0).astype(np.float32)
rg=g(ref); H,W=ref.shape[:2]
# chain: estimate frame->ref starting from the frame nearest the ref, warm-starting each from its neighbour
order=sorted(range(len(frames)), key=lambda i: abs(a+i/fps-h))
warps={}; out=[None]*len(frames); res=[]
crit=(cv2.TERM_CRITERIA_EPS|cv2.TERM_CRITERIA_COUNT,200,1e-6)
for i in order:
    nb=[k for k in (i-1,i+1) if k in warps]
    w=warps[nb[0]].copy() if nb else np.eye(3,dtype=np.float32)
    try:
        cc,w=cv2.findTransformECC(rg,g(frames[i]),w,cv2.MOTION_HOMOGRAPHY,crit,None,5)
    except cv2.error as e:
        cc=-1
    warps[i]=w
    S_=np.diag([sc,sc,1]).astype(np.float32); Wf=np.linalg.inv(S_)@w@S_
    warped=cv2.warpPerspective(frames[i],Wf,(W,H),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP)
    mask=cv2.warpPerspective(np.full((H,W),255,np.uint8),Wf,(W,H),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP)
    mask=cv2.erode(mask,np.ones((9,9),np.uint8)); m=cv2.GaussianBlur(mask,(31,31),0)[...,None]/255.0
    o=(warped*m+ref*(1-m)).astype(np.uint8); out[i]=o
    res.append((i,cc,float(np.abs(o.astype(np.float32)-ref).mean()),float(np.abs(frames[i].astype(np.float32)-ref).mean())))
for i,cc,r,r0 in sorted(res)[::6]: print(f"t={a+i/fps:6.2f} cc={cc:.3f} resid={r:5.2f} (unstabilised {r0:5.2f})")
np.save(name+'.npy',np.stack(out))
# temporal std map = where motion remains
st=np.stack([cv2.cvtColor(o,cv2.COLOR_BGR2GRAY) for o in out]).astype(np.float32).std(0)
cv2.imwrite(name+'_motion.jpg',np.clip(st*6,0,255).astype(np.uint8))
k=len(out); cv2.imwrite(name+'_strip.jpg',np.hstack([cv2.resize(out[j],(640,360)) for j in (0,k//2,k-1)]))
