// The Horizon: a dark line, a night sky behind it, and water made of the student's own words. One fragment shader. Its textures:
// the words (sea.ts draws those), a nebula and a band of haze (assets/sky). The stars are worked out here, so they are sharp at
// any size and can twinkle. uH = the line, uX = where Milo is, uG = how bright his corner is, uS = how much sky, uN = where the
// nebula is (middle, size), uK = how much of it and which one.
export const SEA_VERT = "#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}";
export const SEA_FRAG = `#version 300 es
precision highp float;out vec4 O;uniform vec2 uR;uniform float uD,uT,uH,uX,uG,uDim,uV,uMix;uniform vec2 uM;uniform sampler2D A,B,N,Z;uniform vec4 uN;uniform vec2 uK;uniform float uS;uniform vec4 W[14];
float line(float x){float a=x-uX;return uH+uV*(sin(abs(a)*.11-uT*9.)*2.6+sin(abs(a)*.047-uT*5.3)*1.6)*exp(-abs(a)/170.);}
float rnd(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
vec3 star(vec2 p,float S,float thr,float k,float amp){vec2 g=floor(p/S),f=p-g*S;float a=rnd(g+S);if(a<thr)return vec3(0.);
 float b=rnd(g*1.7+S*2.),m=rnd(g+S*3.1),q=pow((a-thr)/(1.-thr),k);vec2 e=f-S*(.16+.68*vec2(b,m));float d2=dot(e,e),r=.42+.34*q;
 float l=exp(-d2/(r*r))*(.10+2.6*q)+q*q*.10*exp(-d2/9.);l*=1.+.38*sin(uT*(.5+1.7*b)+m*40.)*smoothstep(.05,.4,q);
 return amp*l*(m<.62?vec3(.92,.88,1.):m<.86?vec3(.74,.72,1.05):vec3(1.02,.9,.92));}
vec3 sky(vec2 p,float yl){if(uS<=0.)return vec3(0.);float W=uR.x/uD,fade=pow(clamp((yl-p.y)/max(yl*.44,1.),0.,1.),.8);if(fade<=0.)return vec3(0.);
 vec2 hz=vec2(p.x/W,p.y/max(yl*1.06,W*.34));float h=textureLod(Z,hz,0.).r;h*=h;
 vec3 s=(uS>.3?star(p,7.,.86-.50*h,2.6,.30*(.35+1.9*h))*uS:vec3(0.))+star(p+71.,19.,.74,4.,.52)*uS+star(p+33.,67.,.46,3.4,1.05);
 s+=h*vec3(.026,.017,.058);
 if(uK.x>0.){vec2 q=(p-uN.xy)/uN.zw+.5;if(q.x>0.&&q.x<1.&&q.y>0.&&q.y<1.){vec3 n=pow(textureLod(N,vec2((q.x+uK.y)*.5,q.y),0.).rgb,vec3(2.2));s=s*(1.-.55*uK.x*clamp(n.b*3.,0.,1.))+n*uK.x*1.05;}}
 vec2 z=vec2((p.x-W*.5)/250.,(p.y-yl*.44)/92.);z*=z;s*=1.-.66*(1.-uDim)*exp(-(z.x*z.x+z.y*z.y));
 return s*fade*uS;}
void main(){vec2 p=vec2(gl_FragCoord.x,uR.y-gl_FragCoord.y)/uD;float dx=p.x-uX,ax=abs(dx),yl=line(p.x),dy=p.y-yl,ay=abs(dy);
vec3 c=vec3(.0029,.0021,.0050);
float br=uG;float wide=exp(-ax/250.)*exp(-ay/46.),mid=exp(-pow(ax/112.,1.35))*exp(-ay/19.),veil=exp(-sqrt(dx*dx/202500.+dy*dy/42000.)*2.4);
if(dy<0.){float k=br*mix(1.,.42,uDim);c+=k*(wide*vec3(.030,.014,.092)+mid*vec3(.125,.066,.30)+veil*vec3(.030,.014,.098));c+=sky(p,yl);

}else{float d=dy+.4;float wx=dx/d*1.8,wz=900./d,px=450./(d*d);float hh=0.,hx=0.,hz=0.;
 for(int i=0;i<14;i++){vec4 w=W[i];float k=length(w.xy);float a=w.x*wx+w.y*wz+w.w+uT*sqrt(k)*.42;float g=w.z*exp(-k*px*.11);hh+=g*sin(a);float q=g*cos(a);hx+=w.x*q;hz+=w.y*q;}
 float d2=d*(1.+hh*2.1),V=16500.,r=V/d2,row=floor(r),f=1.-(r-row),fr=V/(d2*d2);float u=dx/d*1003.+hx*20.+mod(row*1733.,4096.);
 f=clamp(f,.02,.98);vec2 uv=vec2(u/4096.,(mod(row,64.)+f)/64.);vec2 gx=vec2(1003./d/4096./uD,0.),gy=vec2(0.,fr/64./uD);
 vec2 t=mix(textureGrad(A,uv,gx,gy).rg,textureGrad(B,uv,gx,gy).rg,uMix);float ct=clamp((1./fr-.5)/4.5,0.,1.);float tx=1.+(t.r/.085-1.)*(.28+.72*ct);
 vec3 e=normalize(vec3(wx,-1.,wz)),n=normalize(vec3(-hx,1.,-hz)),Rf=reflect(e,n),L=normalize(vec3(-wx,.35,70.));float cx=Rf.x-L.x,cy=(Rf.y-L.y)*.42,a2=cx*cx+cy*cy;
 float sp=exp(-a2/.011),bd=exp(-a2/.13),far=1.-exp(-d/30.),ink=.35+.65*tx;
 float base=(.0020+.0085*exp(-d/260.))*(1.-.45*min(d/528.,1.));c+=base*tx*vec3(.62,.44,1.18);
 c+=br*(.026*bd+.185*sp)*far*exp(-d/340.)*ink*vec3(.80,.50,1.26);
 float md=distance(p,uM);c+=.030*exp(-md*md/9800.)*ct*tx*vec3(.72,.55,1.2);
 c+=uG*vec3(.040,.021,.084)*exp(-sqrt(dx*dx*.2+dy*dy)/74.)*(.55+.45*min(tx,1.8));
 c+=br*(wide*vec3(.022,.010,.064)+mid*vec3(.070,.034,.16));
 c+=t.g*ct*vec3(.60,.42,1.05)*(.26+.62*exp(-ax/420.))*(.5+.5*smoothstep(0.,200.,d));}
float tp=1.-pow(min(ax/max(uR.x/uD*.44,300.),1.),1.7),hw=.18+1.45*tp,cov=clamp((hw-abs(dy))*uD+.5,0.,1.)*min(tp*6.,1.);cov*=1.-.8*br*exp(-dx*dx/210.);c*=1.-cov;
float t1=dy+hw,rim=exp(-t1*t1/.14)*min(tp*5.,1.),li=.045+(.85*exp(-ax/130.)+1.4*exp(-ax/36.)+.20*exp(-ax/420.))*br;c+=rim*li*vec3(.98,.90,1.03);
c=1.-exp(-1.25*c);c=mix(12.92*c,1.055*pow(max(c,1e-5),vec3(1./2.4))-.055,step(.0031308,c));O=vec4(c+(rnd(gl_FragCoord.xy)+rnd(gl_FragCoord.yx+7.)-1.)/255.,1.);}`;
