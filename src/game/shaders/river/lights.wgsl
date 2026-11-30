
let rRiverShare=clamp(input.vRD.w,0.0,1.0);
let rXz=input.worldPos.xz;
let rGround=riverGround(input.vRA.z,input.vRB,input.vRC,input.vRD,input.vRA.w,input.vRE.xyz,input.vRA.x,input.vRA.y);
let rDepthTrue=-rGround;
let rIsRiver=input.vRG.z>0.5;
if(rIsRiver&&rDepthTrue<=0.0){discard;}
let rDepth=max(rDepthTrue,RIVER_DEPTH_FLOOR);
let rVel=input.vRF.xy;
let rWind=material.riverWind;
let rWindK=material.riverWindSpeed;
let rSlack=input.vRG.y;
let rRiffle=input.vRF.z;
let rPoolShare=input.vRF.w;
let rSpeed=length(rVel);
let rTan=normalize(vec2<f32>(1.0,input.vRG.w));
let rAcrossDir=vec2<f32>(-rTan.y,rTan.x);
let rDrift=rVel+rWind*(0.04+0.3*rWindK);
let rT=material.riverTime/RIVER_FLOW_PERIOD;
let rJit=0.5*riverNoise(rXz*0.11);
let rPh0=fract(rT+rJit);
let rPh1=fract(rT+rJit+0.5);
let rW0=1.0-abs(2.0*rPh0-1.0);
let rW1=1.0-rW0;
let rUvA0=(rXz-rDrift*rPh0*RIVER_FLOW_PERIOD)/RIVER_TILE_BIG;
let rUvA1=(rXz-rDrift*rPh1*RIVER_FLOW_PERIOD+vec2<f32>(0.37,0.61)*RIVER_TILE_BIG)/RIVER_TILE_BIG;
let rUvB0=(rXz-1.25*rDrift*rPh0*RIVER_FLOW_PERIOD)/RIVER_TILE_FINE+vec2<f32>(0.21,0.77);
let rUvB1=(rXz-1.25*rDrift*rPh1*RIVER_FLOW_PERIOD)/RIVER_TILE_FINE+vec2<f32>(0.64,0.18);
let rMapA0=textureSample(waterBump,waterBumpSampler,rUvA0).xyz*2.0-1.0;
let rMapA1=textureSample(waterBump,waterBumpSampler,rUvA1).xyz*2.0-1.0;
let rMapB0=textureSample(waterBump,waterBumpSampler,rUvB0).xyz*2.0-1.0;
let rMapB1=textureSample(waterBump,waterBumpSampler,rUvB1).xyz*2.0-1.0;
let rSlopeBig=-(rMapA0.xy*rW0+rMapA1.xy*rW1)/max(0.3,0.5*(rMapA0.z+rMapA1.z));
let rSlopeFine=-(rMapB0.xy*rW0+rMapB1.xy*rW1)/max(0.3,0.5*(rMapB0.z+rMapB1.z));
let rSpeedK=clamp(rSpeed/1.6,0.0,1.0);
let rDist=length(input.worldPos-scene.vEyePosition.xyz);
// The ripples: glassy in a pool and a slough, fine and moving with the flow in a run, short and steep over a riffle's stones; filtered with the distance so that the far water is a mirror, not a mush.
var rAmp=mix(0.34,0.80,rSpeedK)*(1.0-0.55*rSlack)*(1.0-0.70*rPoolShare*(1.0-rRiffle))*(1.0+1.4*rRiffle);
if(!rIsRiver){rAmp*=0.5;}
rAmp*=mix(1.0,RIVER_FAR_RIPPLE,smoothstep(RIVER_FAR_FROM,RIVER_FAR_TO,rDist));
var rSlope=(rSlopeBig*0.55+rSlopeFine*0.45)*rAmp;
rSlope+=riverChopSlope(rXz,material.riverTime,rWind,rWindK)*mix(1.0,RIVER_FAR_RIPPLE,smoothstep(RIVER_FAR_FROM,RIVER_FAR_TO,rDist));
let rAlong=dot(rXz,rTan);
let rAcross=dot(rXz,rAcrossDir);
let rStand=rRiffle*smoothstep(0.3,1.2,rSpeed)*0.30*cos(rAlong*6.2831853/RIVER_STAND_LAMBDA+4.0*riverNoise(vec2<f32>(rAcross*0.35,rAlong*0.04)))*mix(1.0,RIVER_FAR_RIPPLE,smoothstep(RIVER_FAR_FROM,RIVER_FAR_TO,rDist));
rSlope+=rTan*rStand;
N=normalize(vec3<f32>(rSlope.x,1.0,rSlope.y));
if(material.riverRain>0.0){
  let rRs=lakeRainSlope(rXz,material.riverTime,material.riverRain,rDist);
  N=normalize(N+vec3<f32>(rRs.x,0.0,rRs.y));
}
N=riverHorizonNormal(N,V);
let rNdV=clamp(dot(N,V),0.0,1.0);
let rF=WATER_F0+(1.0-WATER_F0)*pow(1.0-rNdV,5.0);
// The body: a dark bottle green in the deep, the cobbles' amber-green in the shallows; its opacity by depth (0.35 at 0.3 m, 0.75 at 1 m, 0.95 at 2 m); the estuary's is the sea's.
let rDeepK=smoothstep(RIVER_DEEP_FROM,RIVER_DEEP_TO,rDepth);
let rBodyAlbedo=mix(mix(material.riverShallow,material.riverBody,rDeepK),material.riverBodySea,1.0-rRiverShare);
let rKdMix=mix(material.riverKdSea,material.riverKd,rRiverShare);
let rKdSea=(rKdMix.r+rKdMix.g+rKdMix.b)/3.0;
let rTrans=exp(-mix(2.0*rKdSea,RIVER_OPACITY_K,rRiverShare)*(rDepth+RIVER_SCATTER*smoothstep(0.0,0.45,rDepthTrue)*(1.0-rRiverShare)));
surfaceAlbedo=rBodyAlbedo;
let rAlphaBase=max(1.0-(1.0-rF)*rTrans,0.02);
alpha=rAlphaBase;
let rEdge=smoothstep(0.0,RIVER_EDGE_SOFT,rDepthTrue);
// The foam: broken patches 0.2 to 1 m across on a riffle's crest, by its share and the speed, carried with the flow by the two phases of the ripples' own advection (so they drift and fade, never smear), a few flecks in a slack.
let rFoamUv0=(rXz-rDrift*rPh0*RIVER_FLOW_PERIOD)*RIVER_FOAM_SCALE;
let rFoamUv1=(rXz-rDrift*rPh1*RIVER_FLOW_PERIOD)*RIVER_FOAM_SCALE+vec2<f32>(3.7,8.1);
let rFoamTex0=riverNoise(rFoamUv0)*0.6+riverNoise(rFoamUv0*2.3+vec2<f32>(5.2,1.3))*0.4;
let rFoamTex1=riverNoise(rFoamUv1)*0.6+riverNoise(rFoamUv1*2.3+vec2<f32>(5.2,1.3))*0.4;
let rFoamTex=rFoamTex0*rW0+rFoamTex1*rW1;
let rCrest=rRiffle*smoothstep(0.15,0.9,rSpeedK)*(1.0-smoothstep(0.30,0.85,rDepth));
let rFoamAmount=clamp(rCrest*RIVER_FOAM_AMOUNT,0.0,1.0);
let rFoam=smoothstep(1.0-rFoamAmount,1.0-rFoamAmount+0.12,rFoamTex)*step(0.001,rFoamAmount);
alpha=max(alpha,rFoam*0.9);
// The bank's edge is a thin dark wet line with sparse flecks.
let rWet=(1.0-smoothstep(0.0,RIVER_WET_LINE,rDepthTrue))*step(0.5,input.vRG.z);
let rFleck=step(0.87,riverNoise(rXz*7.0))*(1.0-smoothstep(0.0,0.2,rDepthTrue))*0.8;
alpha=max(alpha,rWet*0.55);
N=normalize(mix(N,vec3<f32>(0.0,1.0,0.0),rFoam*0.6));
// The hand-over at the narrows: the water comes in over a few metres, roughened by a noise.
let rFade=clamp(input.vRE.w*1.5-0.5*riverNoise(rXz*0.45),0.0,1.0);
let rAlphaCut=rEdge*rFade;
alpha*=rAlphaCut;
// Over its last stretch the ribbon gives way to the ground's own paint of the river (the cells beyond the reach are not built; the water fades out before it, so no cell ever pops in).
alpha*=1.0-smoothstep(material.riverReach*RIVER_REACH_FADE,material.riverReach,rDist);
