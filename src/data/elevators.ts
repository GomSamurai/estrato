import { EMPTY_MATERIAL_BAG } from './crafting';
import { MaterialBag, MaterialId } from '../types/game';

export interface ElevatorStationDef {
  id: string;
  depth: number;
  name: string;
  zone: string;
  hidden: boolean;
  side: 'LEFT' | 'CENTER' | 'RIGHT';
  isCorporateFunded?: boolean;
  isoCost: number;
  matCost: Partial<MaterialBag>;
  loreNote: string;
}

export const ELEVATOR_STATIONS: ElevatorStationDef[] = [
  {
    id: 'ELEV_350',
    depth: 350,
    name: 'Estación Alfa · Montacargas de Sonda',
    zone: 'Estrato I · Corteza Profunda',
    hidden: false,
    side: 'RIGHT',
    isCorporateFunded: true,
    isoCost: 0,
    matCost: { ferrita: 10, cuarzo: 5 },
    loreNote:
      'Compuerta pionera financiada por Dirección HELIOS: tu Exo-Rig porta el Kit Inicial exacto (12 Ferrita · 6 Cuarzo) para ensamblarla in situ. Desde aquí, cada estación y reconstrucción exigirá materiales extraídos.',
  },
  {
    id: 'ELEV_850',
    depth: 850,
    name: 'Estación Beta · Bóveda Criogénica',
    zone: 'Estrato II · Falla Glacial',
    hidden: true,
    side: 'LEFT',
    isoCost: 120,
    matCost: { ferrita: 18, cuarzo: 14 },
    loreNote:
      'Entrada sepultada tras escoria glaciar en la pared oeste. Su turbina térmica resiste el colapso del hielo a 850 metros.',
  },
  {
    id: 'ELEV_1450',
    depth: 1450,
    name: 'Estación Gamma · Fragua Auxiliar',
    zone: 'Estrato III · Horno del Manto',
    hidden: true,
    side: 'RIGHT',
    isoCost: 220,
    matCost: { ferrita: 24, cuarzo: 18, ignita: 14 },
    loreNote:
      'Compuerta oculta entre conductos de obsidiana en el sector derecho. Requiere aleación ígnea para no fundir los rieles.',
  },
  {
    id: 'ELEV_2100',
    depth: 2100,
    name: 'Estación Delta · Esclusa Hidrostática',
    zone: 'Estrato IV · Abismo de Presión',
    hidden: true,
    side: 'LEFT',
    isoCost: 350,
    matCost: { ferrita: 30, ignita: 20, titanio: 16 },
    loreNote:
      'Sellada tras titanio endurecido para soportar pulsos de presión extrema antes del Péndulo.',
  },
  {
    id: 'ELEV_2750',
    depth: 2750,
    name: 'Estación Épsilon · Ancla de Fase',
    zone: 'Estrato V · Singularidad',
    hidden: true,
    side: 'RIGHT',
    isoCost: 500,
    matCost: { cuarzo: 26, titanio: 22, eter: 14 },
    loreNote:
      'Nicho cuántico invisible hasta excavar la pared este: estabiliza la fase cromática para imprimir cuerpos intactos.',
  },
  {
    id: 'ELEV_3400',
    depth: 3400,
    name: 'Estación Zeta · Santuario Inconexo',
    zone: 'Estrato VI · Silencio de Alabastro',
    hidden: true,
    side: 'LEFT',
    isoCost: 700,
    matCost: { titanio: 28, eter: 22, alabastro: 14 },
    loreNote:
      'Único refugio sólido bajo el techo vivo blanco. Su ensamblaje requiere alabastro estelar puro.',
  },
  {
    id: 'ELEV_4050',
    depth: 4050,
    name: 'Estación Eta · Baliza del Horizonte',
    zone: 'Estrato VII · Horizonte de Eventos',
    hidden: true,
    side: 'RIGHT',
    isoCost: 950,
    matCost: { ignita: 30, titanio: 30, eter: 28, alabastro: 22 },
    loreNote:
      'Plataforma experimental perdida en el Horizonte. Despeja su cofre sellado para asegurar el tramo final.',
  },
  {
    id: 'ELEV_4600',
    depth: 4600,
    name: 'Estación Omega · Antesala de Cámara Cero',
    zone: 'Estrato VIII · Cámara Cero',
    hidden: true,
    side: 'CENTER',
    isoCost: 1250,
    matCost: {
      ferrita: 40,
      cuarzo: 35,
      ignita: 35,
      titanio: 35,
      eter: 35,
      alabastro: 30,
    },
    loreNote:
      'La última compuerta humana ante el Cronolito Absoluto (5.000m). Exige casi todos los minerales del abismo.',
  },
];

export function getElevatorStationAtDepth(depth: number): ElevatorStationDef | undefined {
  return ELEVATOR_STATIONS.find((st) => st.depth === depth);
}

export function mergeMaterialBags(a?: Partial<MaterialBag>, b?: Partial<MaterialBag>): MaterialBag {
  return {
    ferrita: (a?.ferrita || 0) + (b?.ferrita || 0),
    cuarzo: (a?.cuarzo || 0) + (b?.cuarzo || 0),
    ignita: (a?.ignita || 0) + (b?.ignita || 0),
    titanio: (a?.titanio || 0) + (b?.titanio || 0),
    eter: (a?.eter || 0) + (b?.eter || 0),
    alabastro: (a?.alabastro || 0) + (b?.alabastro || 0),
  };
}

export function getReconstructionCost(
  depth: number,
  discountLevel = 0
): { isoCost: number; matCost: Partial<MaterialBag> } {
  if (depth <= 0) {
    return { isoCost: 0, matCost: { ...EMPTY_MATERIAL_BAG } };
  }
  const mult = Math.max(0.7, 1 - Math.min(3, Math.max(0, discountLevel)) * 0.1);
  const scaleMat = (n: number) => Math.max(1, Math.ceil(n * mult));
  const scaleIso = (n: number) => Math.max(10, Math.round(n * mult));

  let baseIso = 40;
  let baseMats: Partial<MaterialBag> = { ferrita: 6, cuarzo: 3 };

  if (depth >= 4600) {
    baseIso = 750;
    baseMats = { ferrita: 24, cuarzo: 20, ignita: 20, titanio: 22, eter: 22, alabastro: 18 };
  } else if (depth >= 4050) {
    baseIso = 560;
    baseMats = { ferrita: 18, cuarzo: 15, ignita: 16, titanio: 18, eter: 18, alabastro: 12 };
  } else if (depth >= 3400) {
    baseIso = 420;
    baseMats = { ferrita: 14, cuarzo: 12, ignita: 12, titanio: 16, eter: 14, alabastro: 8 };
  } else if (depth >= 2750) {
    baseIso = 300;
    baseMats = { ferrita: 12, cuarzo: 12, ignita: 10, titanio: 14, eter: 9 };
  } else if (depth >= 2100) {
    baseIso = 210;
    baseMats = { ferrita: 14, cuarzo: 10, ignita: 10, titanio: 10 };
  } else if (depth >= 1450) {
    baseIso = 135;
    baseMats = { ferrita: 12, cuarzo: 8, ignita: 8 };
  } else if (depth >= 850) {
    baseIso = 80;
    baseMats = { ferrita: 10, cuarzo: 7 };
  }

  const matCost: Partial<MaterialBag> = {};
  for (const [k, v] of Object.entries(baseMats)) {
    if (v && v > 0) {
      matCost[k as MaterialId] = scaleMat(v);
    }
  }
  return {
    isoCost: scaleIso(baseIso),
    matCost,
  };
}
