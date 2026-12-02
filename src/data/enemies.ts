// Adult Hard-Sci-Fi Xenobiology & Autonomous Threat Catalog for ESTRATO

import { EnemySpeciesId, MaterialId } from '../types/game';

export interface EnemySpec {
  id: EnemySpeciesId;
  name: string;
  code: string;
  iqTier: 1 | 2 | 3 | 4;
  iqLabel: string;
  role: string;
  minDepth: number;
  maxDepth: number;
  maxHp: number;
  speed: number;
  contactDamageO2: number;
  xpReward: number;
  isoReward: number;
  matDrop: MaterialId;
  accentColor: string;
  weakness: string;
  autopsyLore: string;
}

export const ENEMY_SPECS: Record<EnemySpeciesId, EnemySpec> = {
  LITHOPHAGE: {
    id: 'LITHOPHAGE',
    name: 'Litófago Ciego',
    code: 'XENO-01',
    iqTier: 1,
    iqLabel: 'IQ-I · INSTINTIVO',
    role: 'Devorador de Estrato',
    minDepth: 35,
    maxDepth: 2800,
    maxHp: 2,
    speed: 2.1,
    contactDamageO2: 9,
    xpReward: 22,
    isoReward: 8,
    matDrop: 'ferrita',
    accentColor: '#FB7185',
    weakness: 'Vulnerable a caída de bloques y broca directa.',
    autopsyLore: 'Larva mineral de quitina silícea. Carece de ojos; tritura roca blanda con mandíbulas piezoeléctricas y muere aplastada sin notar los desprendimientos sobre su caparazón.',
  },
  THERMAL_LEECH: {
    id: 'THERMAL_LEECH',
    name: 'Sanguijuela Térmica',
    code: 'XENO-02',
    iqTier: 1,
    iqLabel: 'IQ-I · EMBOSCADA',
    role: 'Depredador de Techo',
    minDepth: 95,
    maxDepth: 3600,
    maxHp: 2,
    speed: 2.8,
    contactDamageO2: 11,
    xpReward: 26,
    isoReward: 10,
    matDrop: 'ignita',
    accentColor: '#F97316',
    weakness: 'Desengánchala picando su techo o intercepta su caída con Parry.',
    autopsyLore: 'Se adhiere a bóvedas oscuras siguiendo la firma infrarroja del exoesqueleto. Al detectar pulso térmico debajo, succiona oxígeno directamente a través de las juntas del traje.',
  },
  CORRUPT_DRONE: {
    id: 'CORRUPT_DRONE',
    name: 'Dron Inspector Corrupto',
    code: 'MAQ-03',
    iqTier: 2,
    iqLabel: 'IQ-II · EVASIVO',
    role: 'Centinela de Sondeo',
    minDepth: 220,
    maxDepth: 4800,
    maxHp: 3,
    speed: 2.9,
    contactDamageO2: 8,
    xpReward: 38,
    isoReward: 14,
    matDrop: 'cuarzo',
    accentColor: '#38BDF8',
    weakness: 'Refleja su proyectil láser con Parry o derríbalo con cadenas.',
    autopsyLore: 'Unidad topográfica de la Primera Brigada reescrita por interferencias abisales. Analiza columnas en Wobble para esquivar rocas y fija puntería antes de disparar.',
  },
  SPORE_STALKER: {
    id: 'SPORE_STALKER',
    name: 'Acechador de Esporas',
    code: 'XENO-04',
    iqTier: 2,
    iqLabel: 'IQ-II · FLANQUEO',
    role: 'Cazador Fotófobo',
    minDepth: 460,
    maxDepth: 4600,
    maxHp: 4,
    speed: 3.6,
    contactDamageO2: 12,
    xpReward: 46,
    isoReward: 18,
    matDrop: 'cuarzo',
    accentColor: '#A3E635',
    weakness: 'Retrocede si apuntas el foco hacia él; vulnerable al fuego y detonaciones.',
    autopsyLore: 'Simbionte micológico que lee la orientación de tu casco. Se retira en penumbra si lo encaras y ataca por la espalda mientras perforas, liberando miasma inflamable.',
  },
  AUTONOMOUS_SAPPER: {
    id: 'AUTONOMOUS_SAPPER',
    name: 'Zapador Autónomo',
    code: 'MAQ-05',
    iqTier: 3,
    iqLabel: 'IQ-III · TÁCTICO',
    role: 'Ingeniero de Derrumbes',
    minDepth: 700,
    maxDepth: 5000,
    maxHp: 5,
    speed: 2.7,
    contactDamageO2: 14,
    xpReward: 68,
    isoReward: 26,
    matDrop: 'titanio',
    accentColor: '#FACC15',
    weakness: 'Escudo frontal bloquea golpes directos: arráncalo con el Garfio o aplástalo.',
    autopsyLore: 'Autómata pesado con escudo anti-broca. Posiciona su chasis encima de tu columna vertical y perfora pilares para provocarte derrumbes intencionados.',
  },
  CRYSTAL_MIMIC: {
    id: 'CRYSTAL_MIMIC',
    name: 'Mímico Cristalino',
    code: 'XENO-06',
    iqTier: 3,
    iqLabel: 'IQ-III · CAMUFLAJE',
    role: 'Emboscador Litomorfo',
    minDepth: 950,
    maxDepth: 5000,
    maxHp: 4,
    speed: 3.9,
    contactDamageO2: 13,
    xpReward: 62,
    isoReward: 24,
    matDrop: 'eter',
    accentColor: '#C084FC',
    weakness: 'Detectable por su parpadeo sutil; susceptible a cadenas cromáticas y Garfio.',
    autopsyLore: 'Organismo depredador que refracta su caparazón imitando minerales cromáticos. Despierta al oír vibración cercana y desordena bloques para arruinar igniciones.',
  },
  CHRONOLITH_WRAITH: {
    id: 'CHRONOLITH_WRAITH',
    name: 'Espectro del Cronolito',
    code: 'ANOM-07',
    iqTier: 4,
    iqLabel: 'IQ-IV · PREDICTIVO',
    role: 'Asesino de Fase',
    minDepth: 1650,
    maxDepth: 5000,
    maxHp: 6,
    speed: 4.1,
    contactDamageO2: 16,
    xpReward: 95,
    isoReward: 38,
    matDrop: 'eter',
    accentColor: '#F472B6',
    weakness: 'Recibe ×2 daño de detonaciones en cadena y Overdrive sísmico.',
    autopsyLore: 'Eco causal humano atrapado fuera de fase temporal. Atraviesa roca sólida, predice tu vector de desplazamiento e induce Wobble en el techo sobre tu ruta.',
  },
  HIVE_ARCHON: {
    id: 'HIVE_ARCHON',
    name: 'Arconte de Colmena',
    code: 'ANOM-08',
    iqTier: 4,
    iqLabel: 'IQ-IV · COORDINADOR',
    role: 'Nodo Sináptico Abisal',
    minDepth: 2300,
    maxDepth: 5000,
    maxHp: 8,
    speed: 2.3,
    contactDamageO2: 15,
    xpReward: 140,
    isoReward: 55,
    matDrop: 'alabastro',
    accentColor: '#E879F9',
    weakness: 'Prioridad máxima: al caer descoordina a todos los hostiles cercanos.',
    autopsyLore: 'Entidad cerebral de simetría radial. Transmite telemetría sináptica a drones y depredadores del sector para ejecutar pinzas coordinadas y orbes gravitatorios.',
  },
};

export const ENEMY_SPECIES_ORDER: EnemySpeciesId[] = [
  'LITHOPHAGE',
  'THERMAL_LEECH',
  'CORRUPT_DRONE',
  'SPORE_STALKER',
  'AUTONOMOUS_SAPPER',
  'CRYSTAL_MIMIC',
  'CHRONOLITH_WRAITH',
  'HIVE_ARCHON',
];

