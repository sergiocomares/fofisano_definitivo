(function () {
  "use strict";
  const profile = {
    age: 41, height: 184, weight: 96, level: "intermedio",
    goal: "Perder grasa y ganar masa muscular", environment: "gimnasio",
    equipment: ["máquina", "mancuernas", "barra", "polea", "peso corporal", "cinta", "bicicleta"],
    discomfort: "Molestia recurrente en la zona externa/posterior del antebrazo en algunos tirones, especialmente jalones.",
    restricted: ["Jalón amplio", "Pullover en polea", "Remo en máquina"]
  };
  const rows = [
    ["Press de pecho en máquina","Pecho","máquina",false,"Tren superior|Full Body","Tríceps|Hombros",3,"8-12",90,10],
    ["Press inclinado con mancuernas","Pecho","mancuernas",false,"Tren superior|Full Body","Tríceps|Hombros",3,"8-12",90,11],
    ["Peck Deck","Pecho","máquina",false,"Tren superior|Full Body","Hombros",3,"10-15",60,20],
    ["Press hombro en máquina","Hombros","máquina",false,"Tren superior|Full Body","Tríceps",3,"8-12",90,15],
    ["Elevaciones laterales","Hombros","mancuernas",false,"Tren superior|Full Body","",3,"12-15",60,30],
    ["Tríceps en polea","Tríceps","polea",false,"Tren superior|Full Body","",3,"10-15",60,40],
    ["Press inclinado en máquina","Pecho","máquina",false,"Tren superior|Full Body","Tríceps|Hombros",3,"8-12",90,16],
    ["Press de hombros con mancuernas","Hombros","mancuernas",false,"Tren superior|Full Body","Tríceps",3,"8-12",90,17],
    ["Jalón amplio","Espalda","polea",true,"Tren superior|Full Body","Bíceps",3,"8-12",90,12],
    ["Pullover en polea","Espalda","polea",true,"Tren superior|Full Body","Hombros",3,"10-12",90,12],
    ["Remo en máquina","Espalda","máquina",true,"Tren superior|Full Body","Bíceps",3,"8-12",90,12],
    ["Prensa de piernas","Cuádriceps","máquina",false,"Tren inferior|Full Body","Glúteos",3,"8-12",120,10],
    ["Extensión de cuádriceps","Cuádriceps","máquina",false,"Tren inferior|Full Body","",3,"10-15",60,30],
    ["Peso muerto rumano","Isquiotibiales","barra",false,"Tren inferior|Full Body","Glúteos",3,"8-12",120,11],
    ["Curl femoral en máquina","Isquiotibiales","máquina",false,"Tren inferior|Full Body","",3,"10-15",60,25],
    ["Sentadilla goblet","Cuádriceps","mancuernas",false,"Tren inferior|Full Body","Glúteos",3,"8-12",90,12],
    ["Hip thrust en máquina","Glúteos","máquina",false,"Tren inferior|Full Body","Isquiotibiales",3,"8-12",90,15],
    ["Elevación de gemelos en máquina","Gemelos","máquina",false,"Tren inferior|Full Body","",3,"12-15",60,40],
    ["Máquina de abdominales","Abdominales","máquina",false,"Tren inferior|Full Body","",3,"10-15",60,50],
    ["Plancha","Abdominales","peso corporal",false,"Tren inferior|Full Body|Calistenia","",3,"30-45 s",60,50],
    ["Cinta de correr","Cardio","cinta",false,"Cardio","Piernas",1,"20 min",0,10],
    ["Bicicleta estática","Cardio","bicicleta",false,"Cardio","Piernas",1,"20 min",0,20],
    ["Caminata en cinta","Cardio","cinta",false,"Cardio","Piernas",1,"5 min",30,21],
    ["Caminata inclinada en cinta","Cardio","cinta",false,"Cardio","Piernas",1,"5 min",30,22],
    ["Marcha en el sitio","Cardio","peso corporal",false,"Cardio","Piernas",1,"5 min",30,23],
    ["Paso lateral continuo","Cardio","peso corporal",false,"Cardio","Piernas",1,"5 min",30,24],
    ["Caminata con pasos atrás","Cardio","peso corporal",false,"Cardio","Piernas",1,"5 min",30,25],
    ["Rodillas elevadas en marcha","Cardio","peso corporal",false,"Cardio","Piernas",1,"5 min",30,26],
    ["Talones a glúteos en marcha","Cardio","peso corporal",false,"Cardio","Piernas",1,"5 min",30,27],
    ["Pasos de tijera sin salto","Cardio","peso corporal",false,"Cardio","Piernas",1,"5 min",30,28],
    ["Baile aeróbico suave","Cardio","peso corporal",false,"Cardio","Piernas",1,"5 min",30,29],
    ["Marcha con pasos diagonales","Cardio","peso corporal",false,"Cardio","Piernas",1,"5 min",30,30]
  ];
  const exercises = rows.map(([name, muscle, equipment, restricted, types, secondary, sets, reps, rest, order]) =>
    ({ name, muscle, equipment, restricted, types: types.split("|"), secondary: secondary ? secondary.split("|") : [], sets, reps, rest, order }));
  Object.assign(exercises.find(ex => ex.name === "Plancha"), {
    calisthenics: true, unit: "segundos", group: "Core", alternatives: "Apoyando las rodillas o reduciendo el tiempo."
  });
  const calisGroups = { Pecho: "Empuje", Tríceps: "Empuje", Hombros: "Empuje", Espalda: "Tirón",
    Cuádriceps: "Piernas", Glúteos: "Piernas", Gemelos: "Piernas", Abdominales: "Core" };
  const calisthenics = [
    ["Flexiones clásicas", "Pecho", "peso corporal", false, "Tríceps|Hombros", "8-15", 10, "Flexiones inclinadas o apoyando las rodillas."],
    ["Flexiones diamante", "Tríceps", "peso corporal", false, "Pecho|Hombros", "6-12", 12, "Flexiones clásicas o inclinadas."],
    ["Flexiones inclinadas", "Pecho", "apoyo elevado", false, "Tríceps|Hombros", "8-15", 11, "Varía la altura de un apoyo estable."],
    ["Fondos en paralelas", "Tríceps", "paralelas", false, "Pecho|Hombros", "6-12", 13, "Reduce el rango o usa asistencia si resulta tolerable."],
    ["Pike push-ups", "Hombros", "peso corporal", false, "Tríceps", "6-12", 14, "Flexiona las rodillas o eleva las manos sobre un apoyo estable."],
    ["Dominadas pronas", "Espalda", "barra de dominadas", true, "Bíceps", "5-10", 15, ""],
    ["Dominadas supinas", "Espalda", "barra de dominadas", true, "Bíceps", "5-10", 16, ""],
    ["Remo invertido", "Espalda", "barra de dominadas", true, "Bíceps", "8-12", 17, ""],
    ["Dominadas asistidas", "Espalda", "barra de dominadas", true, "Bíceps", "5-10", 18, ""],
    ["Sentadillas con peso corporal", "Cuádriceps", "peso corporal", false, "Glúteos", "10-20", 20, "Usa un apoyo estable o reduce la profundidad."],
    ["Zancadas", "Cuádriceps", "peso corporal", false, "Glúteos", "8-12 por pierna", 21, "Usa un apoyo estable o reduce el recorrido."],
    ["Sentadilla búlgara", "Cuádriceps", "apoyo elevado", false, "Glúteos", "8-12 por pierna", 22, "Zancadas o sentadillas con peso corporal."],
    ["Puente de glúteos", "Glúteos", "peso corporal", false, "Isquiotibiales", "10-20", 23, "Ajusta el recorrido; a una pierna aumenta la dificultad."],
    ["Elevaciones de gemelos", "Gemelos", "peso corporal", false, "", "12-20", 24, "Usa un apoyo estable; a una pierna aumenta la dificultad."],
    ["Plancha lateral", "Abdominales", "peso corporal", false, "", "20-40 s", 51, "Apoya las rodillas o reduce el tiempo.", "segundos"],
    ["Elevaciones de rodillas", "Abdominales", "peso corporal", false, "", "8-15", 52, "Hazlas desde el suelo y reduce el recorrido si resulta necesario."],
    ["Elevaciones de piernas", "Abdominales", "peso corporal", false, "", "8-15", 53, "Flexiona las rodillas o reduce el recorrido."],
    ["Dead bug", "Abdominales", "peso corporal", false, "", "8-12 por lado", 54, "Reduce el recorrido o mueve solo las piernas."]
  ];
  calisthenics.forEach(([name, muscle, equipment, restricted, secondary, reps, order, alternatives, unit]) => {
    const group = calisGroups[muscle];
    const types = ["Calistenia"];
    if (group === "Empuje") types.push("Tren superior", "Full Body");
    if (group === "Piernas" || group === "Core") types.push("Tren inferior", "Full Body");
    exercises.push({ name, muscle, equipment, restricted, types, secondary: secondary ? secondary.split("|") : [],
      sets: 3, reps, rest: 60, order, calisthenics: true, unit: unit || "repeticiones", group: calisGroups[muscle], alternatives });
  });
  const hiitExisting = {
    "Flexiones clásicas": ["Empuje", true], "Flexiones inclinadas": ["Empuje", true],
    "Sentadillas con peso corporal": ["Piernas", true], "Zancadas": ["Piernas", true],
    "Plancha": ["Core", true], "Dead bug": ["Core", true], "Puente de glúteos": ["Piernas", true]
  };
  exercises.forEach(ex => {
    if (hiitExisting[ex.name]) {
      ex.types.push("HIIT");
      [ex.hiitGroup, ex.lowImpact] = hiitExisting[ex.name];
    }
  });
  [
    ["Jumping jacks", "Cardio", "Cardio", false, "Jumping jacks sin salto, si los toleras."],
    ["Jumping jacks sin salto", "Cardio", "Cardio", true, "Marcha rápida, si la toleras."],
    ["Sentadillas con salto", "Cuádriceps", "Piernas", false, "Sentadillas con peso corporal, si las toleras."],
    ["Mountain climbers", "Abdominales", "Core", true, "Dead bug, si lo toleras."],
    ["Burpees", "Cardio", "Cardio", false, "Marcha rápida, si la toleras."],
    ["Skipping en el sitio", "Cardio", "Cardio", false, "Marcha rápida, si la toleras."],
    ["Rodillas al pecho", "Cardio", "Cardio", false, "Rodillas elevadas en marcha, si las toleras."],
    ["Plancha con toque de hombros", "Abdominales", "Core", true, "Dead bug, si lo toleras."],
    ["Escaladores cruzados", "Abdominales", "Core", true, "Dead bug, si lo toleras."],
    ["Marcha rápida", "Cardio", "Cardio", true, "Reduce el ritmo si lo necesitas."]
  ].forEach(([name, muscle, hiitGroup, lowImpact, alternatives]) => {
    exercises.push({ name, muscle, hiitGroup, lowImpact, alternatives, equipment: "peso corporal", restricted: false,
      types: ["HIIT"], secondary: [], sets: 3, reps: "30-40 s", rest: 15, order: 50, calisthenics: true, unit: "segundos" });
  });
  window.FofisanoData = { profile, exercises };
}());
