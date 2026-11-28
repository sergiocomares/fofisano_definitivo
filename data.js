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
    ["Plancha","Abdominales","peso corporal",false,"Tren inferior|Full Body","",3,"30-45 s",60,50],
    ["Cinta de correr","Cardio","cinta",false,"Cardio","Piernas",1,"20 min",0,10],
    ["Bicicleta estática","Cardio","bicicleta",false,"Cardio","Piernas",1,"20 min",0,20]
  ];
  const exercises = rows.map(([name, muscle, equipment, restricted, types, secondary, sets, reps, rest, order]) =>
    ({ name, muscle, equipment, restricted, types: types.split("|"), secondary: secondary ? secondary.split("|") : [], sets, reps, rest, order }));
  window.FofisanoData = { profile, exercises };
}());
