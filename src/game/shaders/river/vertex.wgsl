out.vRA=rA;out.vRB=rB;out.vRC=rC;out.vRD=rD;out.vRE=rE;out.vRF=rF;out.vRG=rG;out.vRH=rH;out.vRI=rI;out.vRJ=rJ;
if(out.clipPos.w>${biasFrom}){
  let riverSpacing=clamp(out.clipPos.w/${spacingDivide},1.0,64.0);
  let riverBias=min(${biasShare}*riverSpacing,0.5*out.clipPos.w);
  let riverP=${frameBlock}.${frameProjectionName};
  out.clipPos.z+=abs(riverP[3].z)*riverBias/(out.clipPos.w-riverBias);
}
