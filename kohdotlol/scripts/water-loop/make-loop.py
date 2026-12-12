import cv2, numpy as np, sys, subprocess
name, ref_idx, K, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
F=np.load(name+'.npy').astype(np.float32); ref=F[ref_idx]
g=np.stack([cv2.cvtColor(f.astype(np.uint8),cv2.COLOR_BGR2GRAY) for f in F]).astype(np.float32)
# water = where it keeps changing AND is blue-green in the reference
st=cv2.GaussianBlur(g.std(0),(0,0),6)
b,gr,r=cv2.split(ref); teal=((gr-r)>12)&((b-r)>8)
teal=cv2.dilate(teal.astype(np.uint8),np.ones((15,15),np.uint8))
m=((st>3.0)&(teal>0)).astype(np.uint8)
m=cv2.morphologyEx(m,cv2.MORPH_CLOSE,np.ones((21,21),np.uint8)); m=cv2.dilate(m,np.ones((9,9),np.uint8))
m=cv2.GaussianBlur(m.astype(np.float32),(0,0),7)[...,None]
cv2.imwrite(name+'_mask.jpg',(m[...,0]*255).astype(np.uint8))
N=len(F); L=N-K; H,W=ref.shape[:2]
p=subprocess.Popen(['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','bgr24','-s',f'{W}x{H}','-r','24','-i','-','-c:v','libx264','-crf','20','-preset','slow','-pix_fmt','yuv420p','-g','12','-keyint_min','12','-sc_threshold','0','-movflags','+faststart','-an',out],stdin=subprocess.PIPE)
for i in range(L):
    f=F[i+K]
    if i>=L-K:                       # tail dissolves into the head
        a=(i-(L-K)+1)/(K+1); f=F[i+K]*(1-a)+F[i-(L-K)]*a
    o=f*m+ref*(1-m)
    p.stdin.write(np.clip(o,0,255).astype(np.uint8).tobytes())
p.stdin.close(); p.wait(); print('frames',L,'seconds',L/24)
