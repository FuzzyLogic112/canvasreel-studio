"""Regenerate the original miniature film. Requires numpy, Pillow and FFmpeg."""
from pathlib import Path
import math, random, subprocess, wave
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from tempfile import TemporaryDirectory

root=Path(__file__).resolve().parents[1]/'docs'/'film'
root.mkdir(exist_ok=True,parents=True)
W,H=1280,720
fps=24
def color(c):return tuple(bytes.fromhex(c))
rng=np.random.default_rng(52)
grain=rng.normal(0,2,(H,W,1)).astype(np.int16)
def frame(k,f):
 t=f/fps
 u=f/119
 rand=random.Random(24)
 sky,edge,sea,deep,sun,far,near=[
 ('384868','ff976c','ca7672','173450','ffe8a0','a36670','493858'),
 ('07132e','326085','265579','071630','fff3cc','243957','132747'),
 ('539db0','ffd297','70c1ba','13475b','fff3be','709d9e','32596b')][k]
 y0=[402,372,390][k]
 x0=[930,307,818][k]+u*23
 ysun=[269+u*56,145-u*10,350-u*89][k]
 def ramp(a,b,n):return np.linspace(color(a),color(b),n)
 arr=np.repeat(np.vstack((ramp(sky,edge,y0),ramp(sea,deep,H-y0)))[:,None,:],W,axis=1).astype('uint8')
 im=Image.fromarray(arr)
 d=ImageDraw.Draw(im,'RGBA')
 if k==1:
  for i in range(155):
   x,y=rand.randrange(W),rand.randrange(y0-30)
   d.ellipse((x,y,x+2,y+2),fill=(239,249,255,int(140+90*math.sin(i+t*2))))
 for r in range(230,38,-4):
  d.ellipse((x0-r,ysun-r,x0+r,ysun+r),fill=color(sun)+(2 if k==1 else 4,))
 r=[81,44,76][k]
 d.ellipse((x0-r,ysun-r,x0+r,ysun+r),fill=color(sun))
 if k==1:d.ellipse((x0-24,ysun-55,x0+55,ysun+23),fill=(22,47,78))
 for i in range(14):
  x=(rand.randrange(1500)+t*(5+i%5))%1500-130;y=rand.randrange(50,y0-55)
  d.polygon([(x-90,y),(x,y-3),(x+48,y-10),(x+85,y-6),(x+189,y)],fill=(255,239,213,18 if k==1 else 47))
 for layer,c in enumerate([far,near]):
  pts=[]
  for x in range(-5,W+9,6):
   q=x+t*(4+layer*7)+k*200
   y=y0-46+layer*36+math.sin(q*.014)*19+math.sin(q*.007)*28+math.sin(q*.036)*5
   pts.append((x,min(y0,y)))
  d.polygon(pts+[(W,y0),(0,y0)],fill=color(c))
 for i in range(620):
  a=rand.random()**1.8
  y=y0+3+(H-y0)*a+2*math.sin(i+t*2)
  x=rand.uniform(-100,W+60)+math.sin(t+i)*(6+15*a)
  length=rand.uniform(6,60)*(a+.45)
  d.line((x,y,x+length,y),fill=(232,249,255,rand.randint(10,49)),width=int(1+a*3))
 for i in range(140):
  y=y0+i*2.25
  x=x0+(30+i*.82)*math.sin(i*21+t*1.8)
  w=rand.uniform(4,42)*(1+i*.004)
  d.line((x-w,y,x+w,y),fill=color(sun)+(int(152-i*.72),),width=2)
 # Lighthouse on a rocky headland
 X=[207,975,261][k]-t*(8 if k!=1 else 19)
 Y=[445,442,438][k]
 scale=[.83,1.19,.93][k]+u*.06
 def pt(a,b):return (X+a*scale,Y+b*scale)
 def poly(ps,c):d.polygon([pt(*p) for p in ps],fill=color(c))
 def rect(a,b,c,e,ink):d.rectangle((*pt(a,b),*pt(c,e)),fill=color(ink))
 side=-1 if k!=1 else 1
 poly([(side*600,0),(side*630,-163),(side*170,-112),(side*58,-75),(12,-71),(-side*42,-59),(-side*107,-30),(-side*142,1)],'112739')
 poly([(-side*140,0),(-side*59,-26),(-side*30,-55),(30,-69),(side*121,-66),(side*200,-25),(side*400,0)],'254154')
 poly([(-39,-62),(-19,-238),(19,-238),(39,-62)],'ffebc6')
 for y in [-210,-145]:
  a=19+(-y*-1+238)*.11
  poly([(-a,y),(a,y),(a+3,y+28),(-a-3,y+28)],'df5943')
 poly([(-39,-62),(-19,-238),(-4,-238),(-3,-62)],'93747a')
 for y in [-168,-106]:rect(3,y,11,y+16,'183243')
 rect(-32,-244,32,-236,'112739');rect(-19,-280,19,-244,'162537');rect(-14,-274,14,-248,'ffdc72')
 poly([(-28,-280),(0,-302),(28,-280)],'b54838')
 rect(-1,-315,1,-296,'142335')
 bx,by=pt(0,-261)
 sweep=math.sin(t*1.24-1.5)
 endx=bx-side*1390*(.55+.45*math.cos(t*.92))
 endy=by+120*sweep+56
 for j in range(8):
  w=150-j*16
  d.polygon([(bx,by-7),(endx,endy-w),(endx,endy+w),(bx,by+8)],fill=(255,236,158,(13 if k==1 else 5)))
 for a in range(58,3,-4):d.ellipse((bx-a,by-a,bx+a,by+a),fill=(255,209,87,10))
 d.ellipse((bx-7,by-7,bx+7,by+7),fill=(255,255,222))
 # Distant gulls
 for i in range(5):
  x=370+i*57+45*t;y=137+37*math.sin(i*1.6+t*.57)
  flap=7*math.sin(t*4+i*1.5)
  d.line([(x-15,y-flap),(x-6,y-3),(x,y+2),(x+6,y-3),(x+16,y-flap)],fill=color(near),width=2)
 # Paper folds rock together about the waterline
 X=[300,205,439][k]+u*[430,541,557][k];Y=[538,588,531][k]+math.sin(t*2.8)*7
 scale=[.85,1.37,.92][k]*(1+.07*math.sin(t*.8))
 theta=.073*math.sin(t*2.8+.8)
 def pt(a,b):return (X+scale*(a*math.cos(theta)-b*math.sin(theta)),Y+scale*(a*math.sin(theta)+b*math.cos(theta)))
 for i in range(24):
  x=X+math.sin(i*12+t*3)*24;w=(110-i*3)*scale;y=Y+6+i*3
  d.line((x-w,y,x+w,y),fill=(255,209,157,max(8,96-i*4)),width=2)
 poly([(-122,-64),(0,-21),(124,-64),(75,0),(-72,0)],'f3ad73')
 poly([(-61,-18),(4,-104),(66,-21)],'fff1c6')
 poly([(4,-104),(66,-21),(11,-14)],'e69e74')
 poly([(-122,-64),(14,-19),(-72,0)],'fff9df')
 poly([(124,-64),(75,0),(-72,0)],'ffdf9f')
 poly([(-72,0),(14,-19),(75,0)],'ffc983')
 for i in range(19):
  x=X-99*scale-i*11;y=Y+(5+i*.46)*math.sin(i*2+t*4)
  d.line((x,y,x+rand.randint(6,27),y),fill=(255,246,217,175-i*8),width=2)
 for i in range(4):
  line=[(x,H-66+i*22+15*math.sin(x*.012+i+t*1.3)+6*math.cos(x*.024-t)) for x in range(0,W+6,5)]
  d.polygon(line+[(W,H),(0,H)],fill=color(deep)+(60+i*35,))
  d.line(line,fill=(255,245,209,37),width=2)
 return np.clip(np.asarray(im).astype(np.int16)+grain,0,255).astype('uint8')
def run(*args):subprocess.run(['ffmpeg','-loglevel','error','-y',*args],check=True)
with TemporaryDirectory() as wd:
 tmp=Path(wd)
 for k in range(3):
  out=root/f'shot{k+1}.mp4'
  pipe=subprocess.Popen(['ffmpeg','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s','1280x720','-r','24','-i','-','-c:v','libx264','-threads','4','-crf','17','-preset','fast','-pix_fmt','yuv420p','-movflags','+faststart',str(out)],stdin=subprocess.PIPE)
  for f in range(120):
   a=frame(k,f)
   if f==0:Image.fromarray(a).save(root/f'frame{k+1}.jpg',quality=93)
   pipe.stdin.write(a.tobytes())
  pipe.stdin.close()
  assert pipe.wait()==0
 sr=48000
 x=np.arange(sr*15)/sr
 sound=np.zeros_like(x)
 for i,chord in enumerate([[50,57,62,66],[45,52,57,61],[47,54,59,62],[43,50,55,59],[50,57,62,66]]):
  f=x-3*i
  env=np.clip(f*2,0,1)*np.clip((3.8-f)*1.2,0,1)
  for n in chord:
   freq=440*2**((n-69)/12)
   sound+=.046*env*(np.sin(2*np.pi*freq*f)+.42*np.sin(2*np.pi*(freq+.48)*f))
  for j,n in enumerate([chord[2],chord[3],chord[1]+12,chord[2]+12,chord[3],chord[1]+12]):
   u=f-j*.5
   v=np.maximum(u,0);phase=2*np.pi*440*2**((n+12-69)/12)*u
   sound+=.14*np.minimum(v*95,1)*np.exp(-3*v)*(np.sin(phase)+.26*np.sin(phase*2.01))
 noise=rng.normal(0,1,len(x))
 sound+=np.convolve(noise,np.ones(23)/23,'same')*.068*(1+.65*np.sin(2.7*x))
 sound*=np.clip((15-x)/1.4,0,1)*np.clip(x*6,0,1)
 with wave.open(str(tmp/'score.wav'),'wb') as file:
  file.setparams((1,2,sr,0,'NONE',''));file.writeframes((sound*46000).clip(-32500,32500).astype('<i2').tobytes())
 run('-i',tmp/'score.wav','-c:a','aac','-b:a','160k',root/'score.m4a')
 (tmp/'list.txt').write_text(''.join("file '"+(root/f'shot{i}.mp4').as_posix()+"'\n" for i in [1,2,3]),encoding='utf8')
 run('-f','concat','-safe','0','-i',tmp/'list.txt','-i',root/'score.m4a','-c','copy','-movflags','+faststart',root/'paper-boat.mp4')
