import { areaCopy, areaRooms } from './room';

export const teamCopy = areaCopy({
  en: {
    'Team desk': 'Team desk',
    'Separate operator console': 'Separate operator console',
    'Team inspection': 'Team inspection',
    'Operator module inspection': 'Operator module inspection',
  },
  es: {
    'Team desk': 'Mesa del equipo',
    'Separate operator console': 'Consola independiente del operador',
    'Team inspection': 'Inspección del equipo',
    'Operator module inspection': 'Inspección de módulos del operador',
  },
  fr: {
    'Team desk': 'Console de l’équipe',
    'Separate operator console': 'Console opérateur séparée',
    'Team inspection': 'Inspection de l’équipe',
    'Operator module inspection': 'Inspection des modules opérateur',
  },
});

export const teamRooms = areaRooms('team', teamCopy, [
  { path: '/ops', title: 'Team desk', description: 'Separate operator console', area: 'team', hidden: true },
  { path: '/platform', title: 'Team inspection', description: 'Operator module inspection', area: 'team', alias: '/home', inPlace: true },
]);
