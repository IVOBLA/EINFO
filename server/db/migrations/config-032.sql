INSERT INTO public.module_defaults(module,settings) VALUES ('regionalEtb', '{
  "warnings":true,"maxAgeMinutes":180,"incidentTypes":[],
  "rules":[
    {"id":"regen-messung","source":"measured","metric":"precip24h","risk":"higher","absolute":0,"relative":0,"hysteresis":0,"threshold":null,"useConfigured":true,"trend":false,"station":""},
    {"id":"regen-nowcast","source":"nowcast","metric":"precip3h","risk":"higher","absolute":0,"relative":0,"hysteresis":0,"threshold":null,"useConfigured":true,"trend":false,"station":""},
    {"id":"boeen-nowcast","source":"nowcast","metric":"gustMax","risk":"higher","absolute":0,"relative":0,"hysteresis":0,"threshold":null,"useConfigured":true,"trend":false,"station":""},
    {"id":"regen-prognose","source":"forecast","metric":"precip48h","risk":"higher","absolute":0,"relative":0,"hysteresis":0,"threshold":null,"useConfigured":true,"trend":false,"station":""},
    {"id":"boeen-prognose","source":"forecast","metric":"gustMax","risk":"higher","absolute":0,"relative":0,"hysteresis":0,"threshold":null,"useConfigured":true,"trend":false,"station":""},
    {"id":"wasserstand","source":"pegel","metric":"level","risk":"higher","absolute":0,"relative":0,"hysteresis":0,"threshold":null,"useConfigured":true,"trend":true,"station":""},
    {"id":"abfluss","source":"pegel","metric":"flow","risk":"higher","absolute":0,"relative":0,"hysteresis":0,"threshold":null,"useConfigured":true,"trend":true,"station":""}
  ]
}'::jsonb);
