
var rRadiance=finalRadianceScaled;
{
  let rRay=reflect(-V,N);
  let rH=max(length(rRay.xz),1.0e-4);
  let rRayDir=rRay.xz/rH;
  var rAcrossK=rRayDir.x*(-rTan.y)+rRayDir.y*rTan.x;
  let rSideSign=select(-1.0,1.0,rAcrossK>=0.0);
  rAcrossK=max(abs(rAcrossK),0.05);
  var rBankTop=0.0;
  var rToBank=0.0;
  var rTree=RIVER_TREE_RIVER;
  if(input.vRG.z>0.5){
    rBankTop=input.vRD.y+input.vRD.z;
    rToBank=max(rBankTop-rSideSign*input.vRA.y,0.5);
  }else{
    rTree=RIVER_TREE_ESTUARY;
    rBankTop=select(input.vRB.y+input.vRB.z,input.vRC.y+input.vRC.z,input.vRC.w>0.0);
    rToBank=max(rBankTop-rSideSign*input.vRA.x,0.5);
  }
  let rSky=rTree/(rToBank/rAcrossK+RIVER_TREE_SETBACK);
  let rOcc=(1.0-smoothstep(rSky-0.08,rSky+0.08,rRay.y/rH))*step(0.0,rRay.y);
  rRadiance=mix(finalRadianceScaled,material.riverShade*colorSpecularEnvReflectance,rOcc*material.riverShadeOn);
}
color=finalIrradiance+rRadiance+finalSpecularScaled+directDiffuse+emissive;
