import {
  aaveFlTakerAbi,
  aaveFrxUsdLiquidatorAbi,
  aaveFrxUsdUnwinderAbi,
  aaveLiquidatorAbi,
  aaveUnwinderAbi,
  batchLiquidatorAbi,
  ghoFmTakerAbi,
  ghoLiquidatorAbi,
  ghoUnwinderAbi,
  morphoLiquidatorAbi,
  morphoUnwinderAbi,
  securitizeLiquidatorHelperAbi,
  siloFlTakerAbi,
  siloLiquidatorAbi,
  siloUnwinderAbi,
} from "../abi/abi.generated";
import {
  AaveFLTaker_bytecode,
  AaveFrxUSDLiquidator_bytecode,
  AaveFrxUSDUnwinder_bytecode,
  AaveLiquidator_bytecode,
  AaveUnwinder_bytecode,
  BatchLiquidator_bytecode,
  GhoFMTaker_bytecode,
  GhoLiquidator_bytecode,
  GhoUnwinder_bytecode,
  MorphoLiquidator_bytecode,
  MorphoUnwinder_bytecode,
  SecuritizeLiquidatorHelper_bytecode,
  SiloFLTaker_bytecode,
  SiloLiquidator_bytecode,
  SiloUnwinder_bytecode,
} from "../bytecode/bytecode.generated";

export const AaveFLTaker = {
  contractType: "AaveFLTaker",
  abi: aaveFlTakerAbi,
  bytecode: AaveFLTaker_bytecode,
} as const;

export const AaveFrxUSDLiquidator = {
  contractType: "AaveFrxUSDLiquidator",
  abi: aaveFrxUsdLiquidatorAbi,
  bytecode: AaveFrxUSDLiquidator_bytecode,
} as const;

export const AaveFrxUSDUnwinder = {
  contractType: "AaveFrxUSDUnwinder",
  abi: aaveFrxUsdUnwinderAbi,
  bytecode: AaveFrxUSDUnwinder_bytecode,
} as const;

export const AaveLiquidator = {
  contractType: "AaveLiquidator",
  abi: aaveLiquidatorAbi,
  bytecode: AaveLiquidator_bytecode,
} as const;

export const AaveUnwinder = {
  contractType: "AaveUnwinder",
  abi: aaveUnwinderAbi,
  bytecode: AaveUnwinder_bytecode,
} as const;

export const BatchLiquidator = {
  contractType: "BatchLiquidator",
  abi: batchLiquidatorAbi,
  bytecode: BatchLiquidator_bytecode,
} as const;

export const GhoFMTaker = {
  contractType: "GhoFMTaker",
  abi: ghoFmTakerAbi,
  bytecode: GhoFMTaker_bytecode,
} as const;

export const GhoLiquidator = {
  contractType: "GhoLiquidator",
  abi: ghoLiquidatorAbi,
  bytecode: GhoLiquidator_bytecode,
} as const;

export const GhoUnwinder = {
  contractType: "GhoUnwinder",
  abi: ghoUnwinderAbi,
  bytecode: GhoUnwinder_bytecode,
} as const;

export const MorphoLiquidator = {
  contractType: "MorphoLiquidator",
  abi: morphoLiquidatorAbi,
  bytecode: MorphoLiquidator_bytecode,
} as const;

export const MorphoUnwinder = {
  contractType: "MorphoUnwinder",
  abi: morphoUnwinderAbi,
  bytecode: MorphoUnwinder_bytecode,
} as const;

export const SecuritizeLiquidatorHelper = {
  contractType: "SecuritizeLiquidatorHelper",
  abi: securitizeLiquidatorHelperAbi,
  bytecode: SecuritizeLiquidatorHelper_bytecode,
} as const;

export const SiloFLTaker = {
  contractType: "SiloFLTaker",
  abi: siloFlTakerAbi,
  bytecode: SiloFLTaker_bytecode,
} as const;

export const SiloLiquidator = {
  contractType: "SiloLiquidator",
  abi: siloLiquidatorAbi,
  bytecode: SiloLiquidator_bytecode,
} as const;

export const SiloUnwinder = {
  contractType: "SiloUnwinder",
  abi: siloUnwinderAbi,
  bytecode: SiloUnwinder_bytecode,
} as const;
