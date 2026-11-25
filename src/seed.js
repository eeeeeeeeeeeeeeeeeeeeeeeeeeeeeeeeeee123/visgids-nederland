'use strict';

// Vult de database met vissoorten, aas, maandkansen en water->soort overrides.
// Idempotent: leegt eerst de soort-tabellen en vult opnieuw.
//
// Per vis één object met duidelijke velden — makkelijk zelf aan te passen:
//   naam            de Nederlandse naam
//   wet             wetenschappelijke naam
//   kenmerken       waaraan je de vis herkent (tekst onder de naam)
//   techniek        hoe je er normaal op vist
//   habitat         in welke wateren: 'lake','pond','river','canal','stream'
//   aas             lijst met aas (eerste = belangrijkste)
//   maanden         kans per maand, 12 tekens (jan..dec):
//                     l = slecht (laag), g = gemiddeld, h = goed (hoog), x = gesloten tijd
//
// Afbeeldingen komen (indien aanwezig) uit images.json — vul die met
//   `node tools/fetch-images.js`.

const { db } = require('./db');

let IMAGES = {};
try { IMAGES = require('./images.json'); } catch (_) { IMAGES = {}; }
// Handmatige correcties (betere foto's) overschrijven de automatische set.
try { Object.assign(IMAGES, require('./images-override.json')); } catch (_) { /* optioneel */ }

const KANS = { l: 'laag', g: 'gemiddeld', h: 'hoog', x: 'gesloten' };

// ---- Maand-patronen (12 tekens, jan..dec) — voor beschermde/niet-opgegeven soorten ----
const M = {
  KARPER: 'llghhhhhhgll', SUMMER_B: 'lllgghhhggll', KWABAAL: 'hhglllllllgh',
  RARE_LOW: 'llllllglllll', RARE_SPRING: 'llllghglllll',
  RARE_AUTUMN: 'lllllllggggl', ELFTFINT: 'lllghgllllll', NOOIT: 'llllllllllll',
};

// ---- Gedeelde aas-sets ----
const A = {
  WITVIS: ['Maden', 'Brood', 'Caster', 'Deeg'],
  RIVERBODEM: ['Wormen', 'Mais', 'Pellets'],
  FOREL: ['Forelpasta', 'Spinner', 'Kunstvlieg', 'Wormen'],
  HARDER: ['Stukje zager/zeepier', 'Brood', 'Vislapje'],
  GOBY: ['Worm', 'Stukje vis', 'Made'],
  KLEIN: ['Heel klein stukje made'],
  BESCHERMD: [], // beschermde soorten: geen aas-blok, alleen melding
};

const T_BESCHERMD = 'Beschermd: niet gericht bevissen; bij vangst direct en voorzichtig terugzetten.';

const SPECIES = [
  { naam: 'Alver', wet: 'Alburnus alburnus', soort: 'inheems',
    kenmerken: 'Klein, slank en zilverkleurig oppervlaktevisje met grote schubben; leeft in grote scholen.',
    techniek: 'Heel licht dobbertuig net onder het oppervlak.',
    habitat: ['river', 'stream', 'lake'], aas: ['Maden', 'Brood', 'Klein stukje worm'], maanden: 'llghhhhhhgll' },
  { naam: 'Amerikaanse dikkop-elrits', wet: 'Pimephales promelas', soort: 'exoot',
    kenmerken: 'Klein, gedrongen uitheems karperachtig visje uit Noord-Amerika; donkere kop.',
    techniek: 'Niet gericht bevist.', habitat: ['pond'], aas: ['Maden', 'Insectenlarven'], maanden: 'llghhhhhhgll' },
  { naam: 'Amerikaanse hondsvis', wet: 'Umbra pygmaea', soort: 'exoot',
    kenmerken: 'Klein, donker bruingevlekt visje van zure vennen en sloten.',
    techniek: 'Niet gericht bevist.', habitat: ['pond'], aas: ['Wormen', 'Maden', 'Aasvisje'], maanden: 'llghhhhghhgg' },
  { naam: 'Atlantische steur', wet: 'Acipenser sturio', soort: 'beschermd',
    kenmerken: 'Grote oervis met beenplaten op de rug en baarddraden; vrijwel uitgestorven.',
    techniek: T_BESCHERMD, habitat: ['river'], aas: A.BESCHERMD, maanden: M.NOOIT },
  { naam: 'Baars', wet: 'Perca fluviatilis', soort: 'inheems',
    kenmerken: 'Groen met donkere dwarsstrepen, rode vinnen en stekelige voorste rugvin.',
    techniek: 'Klein kunstaas, dropshot, worm of made onder dobber.',
    habitat: ['lake', 'pond', 'river', 'canal', 'stream'], aas: ['Shad', 'Jighead', 'Twister', 'Worm'], maanden: 'gggxxhhhhhhh' },
  { naam: 'Barbeel', wet: 'Barbus barbus', soort: 'inheems',
    kenmerken: 'Langgerekt, koperkleurig lijf met onderstandige bek en vier baarddraden.',
    techniek: 'Zwaar feedervissen op de bodem in stroming.',
    habitat: ['river', 'stream'], aas: ['Worm', 'Mais', 'Pellets'], maanden: 'llgxxhhhhggl' },
  { naam: 'Beekforel', wet: 'Salmo trutta fario', soort: 'inheems',
    kenmerken: 'Gestroomlijnde forel met rode en zwarte stippen met lichte ring; koele beken.',
    techniek: 'Spinnen, vliegvissen, drijvend aas.',
    habitat: ['stream', 'lake', 'pond'], aas: ['Forelpasta', 'Kunstvlieg', 'Spinner'], maanden: 'xxxhhhlghxxx' },
  { naam: 'Beekprik', wet: 'Lampetra planeri', soort: 'beschermd',
    kenmerken: 'Klein, aalvormig prikje zonder kaken; ronde zuigbek, geen echte vinnen.',
    techniek: T_BESCHERMD, habitat: ['stream'], aas: A.BESCHERMD, maanden: M.NOOIT },
  { naam: 'Bermpje', wet: 'Barbatula barbatula', soort: 'beschermd',
    kenmerken: 'Klein, gevlekt bodemvisje met baarddraden om de bek; beken en sloten.',
    techniek: T_BESCHERMD, habitat: ['stream', 'river'], aas: A.BESCHERMD, maanden: M.RARE_LOW },
  { naam: 'Bittervoorn', wet: 'Rhodeus amarus', soort: 'beschermd',
    kenmerken: 'Heel klein, hoogruggig visje met paarsige glans; legt eitjes in zoetwatermossels.',
    techniek: T_BESCHERMD, habitat: ['pond', 'canal', 'lake'], aas: A.BESCHERMD, maanden: M.NOOIT },
  { naam: 'Blankvoorn', wet: 'Rutilus rutilus', soort: 'inheems',
    kenmerken: 'Zilveren witvis met rode iris en oranjerode vinnen; algemeenste vis van NL.',
    techniek: 'Lichte dobbervisserij met fijn tuig.',
    habitat: ['lake', 'river', 'stream'], aas: ['Maden', 'Wormen', 'Brood'], maanden: 'gghhgglghhgg' },
  { naam: 'Blauwband', wet: 'Pseudorasbora parva', soort: 'exoot',
    kenmerken: 'Klein invasief visje met donkere lengtestreep op de flank; zeer talrijk.',
    techniek: 'Licht dobbertuig; bijt graag.', habitat: ['stream', 'river', 'pond', 'lake'], aas: ['Maden', 'Brood', 'Wormen'], maanden: 'llghhhhhhgll' },
  { naam: 'Blauwneus', wet: 'Vimba vimba', soort: 'inheems',
    kenmerken: 'Stromingsvis met opvallend stompe, blauwgrijze snuit en onderstandige bek.',
    techniek: 'Feedervissen op de bodem in stroming.', habitat: ['river', 'lake'], aas: ['Stukje vis', 'Zagers', 'Gezouten zeepier'], maanden: 'lllghhhhggll' },
  { naam: 'Bot', wet: 'Platichthys flesus', soort: 'inheems',
    kenmerken: 'Platvis met ogen meestal rechts; ruwe knobbeltjes langs de zijlijn; brak water.',
    techniek: 'Bodemvissen met zeepier of worm in getijdenwater.',
    habitat: ['river', 'canal'], aas: ['Zagers', 'Garnaal', 'Stukje mossel'], maanden: 'llgghhhhhhgl' },
  { naam: 'Brasem', wet: 'Abramis brama', soort: 'inheems',
    kenmerken: 'Hoog, plat, bronskleurig lijf met lange aarsvin; vaak slijmerig.',
    techniek: 'Feeder- of vaste stok met voer; bodemvissen.',
    habitat: ['river', 'lake', 'canal'], aas: ['Boilies', 'Maden', 'Mais'], maanden: 'lgghhhhhhhgl' },
  { naam: 'Bronforel', wet: 'Salvelinus fontinalis', soort: 'exoot',
    kenmerken: 'Forel met marmerpatroon op de rug en witte randen aan de buikvinnen.',
    techniek: 'Kunstaas, forelpasta, vliegvissen.', habitat: ['stream', 'river', 'lake'], aas: A.FOREL, maanden: 'xxxhhggghxxx' },
  { naam: 'Bruine dwergmeerval', wet: 'Ameiurus nebulosus', soort: 'exoot',
    kenmerken: 'Kleine, bruine meerval met acht baarddraden en een vetvin; nachtactief.',
    techniek: 'Bodemvissen met worm in de avond.',
    habitat: ['stream', 'river', 'pond'], aas: ['Wormen', 'Aasvisje', 'Maden'], maanden: 'lllghhhhhgll' },
  { naam: 'Diklipharder', wet: 'Chelon labrosus', soort: 'inheems',
    kenmerken: 'Torpedovormige zeevis met dikke bovenlip; trekt in de zomer zoet water op.',
    techniek: 'Fijn vissen met brood of vislapje in havens/sluizen.',
    habitat: ['river', 'canal'], aas: ['Brood', 'Mosselvlees'], maanden: 'lllghhhhhgll' },
  { naam: 'Donaubrasem', wet: 'Ballerus sapa', soort: 'exoot',
    kenmerken: 'Brasemachtige met heel lange aarsvin en grote ogen; zeldzaam.',
    techniek: 'Feedervissen op de bodem.', habitat: ['river'], aas: A.RIVERBODEM, maanden: 'lllggghhglll' },
  { naam: 'Driedoornige stekelbaars', wet: 'Gasterosteus aculeatus', soort: 'inheems',
    kenmerken: 'Heel klein visje met drie losse rugstekels; mannetje rood in de paaitijd.',
    techniek: 'Niet gericht bevist.', habitat: ['canal', 'stream', 'river', 'lake'], aas: ['Klein stukje worm', 'Klein stukje made', 'Muggenlarven'], maanden: 'llghhhgghgll' },
  { naam: 'Dunlipharder', wet: 'Chelon ramada', soort: 'inheems',
    kenmerken: 'Slanke harder met dunne bovenlip en donkere vlek bij de borstvin.',
    techniek: 'Fijn vissen met brood of vislapje.', habitat: ['river', 'canal'], aas: ['Brood', 'Mosselvlees', 'Pellets'], maanden: 'lllghhhhhgll' },
  { naam: 'Elft', wet: 'Alosa alosa', soort: 'beschermd',
    kenmerken: 'Grote, zijdelings afgeplatte haringachtige met één donkere schoudervlek.',
    techniek: T_BESCHERMD, habitat: ['river'], aas: A.BESCHERMD, maanden: M.ELFTFINT },
  { naam: 'Elrits', wet: 'Phoxinus phoxinus', soort: 'beschermd',
    kenmerken: 'Klein scholenvisje met rij donkere vlekken; mannetje kleurt fel in de paaitijd.',
    techniek: T_BESCHERMD, habitat: ['stream'], aas: A.BESCHERMD, maanden: M.RARE_LOW },
  { naam: 'Europese meerval', wet: 'Silurus glanis', soort: 'inheems',
    kenmerken: 'Enorme, schubloze roofvis met brede bek en lange baarddraden; grootste zoetwatervis.',
    techniek: 'Zwaar materiaal, dood/levend aas op de bodem, klopvissen.',
    habitat: ['river', 'lake'], aas: ['Aasvisje', 'Worm', 'Metal jig'], maanden: 'llgghhhhhgll' },
  { naam: 'Europese zalm', wet: 'Salmo salar', soort: 'beschermd',
    kenmerken: 'Krachtige zalmachtige met x-vormige vlekjes boven de zijlijn; smalle staartwortel.',
    techniek: T_BESCHERMD, habitat: ['river'], aas: A.BESCHERMD, maanden: M.RARE_AUTUMN },
  { naam: 'Fint', wet: 'Alosa fallax', soort: 'beschermd',
    kenmerken: 'Haringachtige trekvis met een rij van enkele donkere vlekken op de flank.',
    techniek: T_BESCHERMD, habitat: ['river'], aas: A.BESCHERMD, maanden: M.ELFTFINT },
  { naam: 'Gestippelde alver', wet: 'Alburnoides bipunctatus', soort: 'beschermd',
    kenmerken: 'Klein stromingsvisje met dubbele stippellijn langs de zijlijn; zeldzaam.',
    techniek: T_BESCHERMD, habitat: ['river', 'stream'], aas: A.BESCHERMD, maanden: M.RARE_LOW },
  { naam: 'Giebel', wet: 'Carassius gibelio', soort: 'inheems',
    kenmerken: 'Gedrongen karperachtige zonder baarddraden; grijsbronzen kleur, taai.',
    techniek: 'Lichte bodemvisserij met voer.',
    habitat: ['pond', 'canal'], aas: ['Mais', 'Maden', 'Wormen', 'Brood'], maanden: 'llghhhhhhgll' },
  { naam: 'Graskarper', wet: 'Ctenopharyngodon idella', soort: 'exoot',
    kenmerken: 'Langgerekt, torpedovormig lijf met grote schubben; uitgezet tegen waterplanten.',
    techniek: 'Oppervlaktevissen, plantaardig aas langs de kant.',
    habitat: ['river', 'lake', 'pond', 'canal'], aas: ['Gras', 'Brood', 'Mais'], maanden: 'lllghhhhhgll' },
  { naam: 'Grootkopkarper', wet: 'Hypophthalmichthys nobilis', soort: 'exoot',
    kenmerken: 'Zeer grote vis met enorme kop en laagstaande ogen; gevlekt; filtervoeder.',
    techniek: 'Lastig te vangen (filtervoeder); soms op fijn deeg/pellets.', habitat: ['river', 'lake'], aas: ['Boilies', 'Mais', 'Pellets'], maanden: 'lllllgggllll' },
  { naam: 'Grote modderkruiper', wet: 'Misgurnus fossilis', soort: 'beschermd',
    kenmerken: 'Lang, paling-achtig bodemvisje met tien baarddraden; modderige sloten.',
    techniek: T_BESCHERMD, habitat: ['pond', 'canal'], aas: A.BESCHERMD, maanden: M.NOOIT },
  { naam: 'Houting', wet: 'Coregonus oxyrinchus', soort: 'beschermd',
    kenmerken: 'Zilveren zalmachtige met spitse, vooruitstekende snuit; vetvin aanwezig.',
    techniek: T_BESCHERMD, habitat: ['river'], aas: A.BESCHERMD, maanden: M.RARE_AUTUMN },
  { naam: 'Karper', wet: 'Cyprinus carpio', soort: 'inheems',
    kenmerken: 'Fors, hoogruggig lijf met vier baarddraden; schub-, spiegel- of naaktvorm.',
    techniek: 'Boilievissen met haarmontage, methodfeeder, oppervlaktevissen.',
    habitat: ['lake', 'pond', 'canal', 'river'], aas: ['Boilies', 'Partikels', 'Brood'], maanden: M.KARPER },
  { naam: 'Kesslers grondel', wet: 'Ponticola kessleri', soort: 'exoot',
    kenmerken: 'Bodemgrondeltje met versmolten buikvinnen (zuignap); brede kop. Invasief.',
    techniek: 'Bodemvissen met klein stukje worm of vis.', habitat: ['river', 'canal'], aas: A.GOBY, maanden: 'llghhhhhhgll' },
  { naam: 'Kleine modderkruiper', wet: 'Cobitis taenia', soort: 'beschermd',
    kenmerken: 'Klein, slank bodemvisje met rij vlekjes en een stekeltje onder het oog.',
    techniek: T_BESCHERMD, habitat: ['pond', 'canal', 'stream'], aas: A.BESCHERMD, maanden: M.NOOIT },
  { naam: 'Kolblei', wet: 'Blicca bjoerkna', soort: 'inheems',
    kenmerken: 'Lijkt op brasem maar kleiner, met grotere ogen en roodachtige borst-/buikvinnen.',
    techniek: 'Lichte bodem- of dobbervisserij met voer.',
    habitat: ['lake', 'canal', 'river'], aas: ['Maden', 'Worm', 'Mais'], maanden: 'llghhhhhhhgl' },
  { naam: 'Kopvoorn', wet: 'Squalius cephalus', soort: 'inheems',
    kenmerken: 'Stromingsvis met grote, brede kop en dikke lippen; donker omrande schubben.',
    techniek: 'Drijvend brood, insectenimitatie, lichte spinvisserij.',
    habitat: ['river', 'stream'], aas: ['Worm', 'Plug', 'Brood'], maanden: 'lghxxhhhhhgl' },
  { naam: 'Kroeskarper', wet: 'Carassius carassius', soort: 'inheems',
    kenmerken: 'Rondere karperachtige zonder baarddraden; goudbruin, bolle rugvin.',
    techniek: 'Fijne dobbervisserij langs vegetatie.',
    habitat: ['river', 'lake'], aas: ['Wormen', 'Maden', 'Mais', 'Brood'], maanden: 'lllghhhhhgll' },
  { naam: 'Kruiskarper', wet: 'Carassius carassius × Cyprinus carpio', soort: 'inheems',
    kenmerken: 'Kruising tussen karper en kroeskarper; gedrongen, hoogrugge karperachtige met korte of geen baarddraden.',
    techniek: 'Dobber- of bodemvissen met voer langs de kant.',
    habitat: ['pond', 'canal', 'river'], aas: ['Wormen', 'Boilies', 'Mais', 'Brood'], maanden: 'lllghhhhglll' },
  { naam: 'Kwabaal', wet: 'Lota lota', soort: 'beschermd',
    kenmerken: 'Aalachtige bodemvis met één baarddraad aan de kin; enige zoetwater-kabeljauw.',
    techniek: T_BESCHERMD, habitat: ['river', 'lake'], aas: A.BESCHERMD, maanden: M.KWABAAL },
  { naam: 'Marmergrondel', wet: 'Proterorhinus semilunaris', soort: 'exoot',
    kenmerken: 'Klein invasief grondeltje met gemarmerd patroon en buisvormige neusgaten.',
    techniek: 'Bodemvissen met klein stukje aas.', habitat: ['river', 'canal', 'lake', 'stream'], aas: ['Maden', 'Wormen', 'Muggenlarven'], maanden: 'llghhhhhhgll' },
  { naam: 'Paling', wet: 'Anguilla anguilla', soort: 'beschermd',
    kenmerken: 'Slangvormig, slijmerig lijf met kleine vinnen; nachtactief. Beschermd, gesloten tijd.',
    techniek: 'Bodemvissen in de avond/nacht; let op de gesloten tijd en regels.',
    habitat: ['lake', 'pond', 'river', 'canal', 'stream'], aas: ['Worm', 'Aasvisje', 'Garnaal'], maanden: M.SUMMER_B },
  { naam: 'Pontische stroomgrondel', wet: 'Neogobius fluviatilis', soort: 'exoot',
    kenmerken: 'Slank invasief grondeltje van zandbodems; versmolten buikvinnen.',
    techniek: 'Bodemvissen met klein stukje aas.', habitat: ['river', 'canal'], aas: ['Maden', 'Wormen', 'Muggenlarven'], maanden: 'llghhhhhhgll' },
  { naam: 'Pos', wet: 'Gymnocephalus cernua', soort: 'inheems',
    kenmerken: 'Klein baarsachtig visje met stekelige rugvin en donkere vlekjes; bijt jaarrond.',
    techniek: 'Bodemvissen met worm of made.',
    habitat: ['river', 'lake', 'canal'], aas: ['Wormen', 'Maden', 'Klein kunstaas'], maanden: 'hhhhgggghhhh' },
  { naam: 'Regenboogforel', wet: 'Oncorhynchus mykiss', soort: 'exoot',
    kenmerken: 'Forel met brede roze/paarse band over de flank en veel kleine zwarte stippen.',
    techniek: 'Kunstaas, forelpasta, spinnen, vliegvissen.',
    habitat: ['pond', 'lake', 'stream'], aas: ['Forelpasta', 'Lepel', 'Spinner'], maanden: 'ghhhhggghhhg' },
  { naam: 'Rivierdonderpad', wet: 'Cottus gobio', soort: 'beschermd',
    kenmerken: 'Klein bodemvisje met grote, brede kop en geen zwemblaas; schuilt tussen stenen.',
    techniek: T_BESCHERMD, habitat: ['stream', 'river'], aas: A.BESCHERMD, maanden: M.NOOIT },
  { naam: 'Riviergrondel', wet: 'Gobio gobio', soort: 'inheems',
    kenmerken: 'Klein bodemvisje met twee baarddraden en rij donkere vlekken; helder, stromend water.',
    techniek: 'Licht bodemtuig op zand-/grindbodem.',
    habitat: ['stream', 'river'], aas: ['Wormen', 'Maden', 'Insectenlarven'], maanden: 'lghhhhhhhhgl' },
  { naam: 'Rivierprik', wet: 'Lampetra fluviatilis', soort: 'beschermd',
    kenmerken: 'Aalvormige prik zonder kaken met ronde zuigbek; trekt rivieren op.',
    techniek: T_BESCHERMD, habitat: ['river'], aas: A.BESCHERMD, maanden: M.RARE_AUTUMN },
  { naam: 'Roofblei', wet: 'Leuciscus aspius', soort: 'inheems',
    kenmerken: 'Grote, slanke roofwitvis met spitse kop; jaagt in de bovenlaag op alvers.',
    techniek: 'Ver werpen met blinkers en kleine shads, snel binnenhalen.',
    habitat: ['river', 'lake', 'canal'], aas: ['Plug', 'Lepel', 'Metal jig', 'Spinner'], maanden: 'llgghhhhhhgl' },
  { naam: 'Ruisvoorn', wet: 'Scardinius erythrophthalmus', soort: 'inheems',
    kenmerken: 'Goudkleurige voorn met felrode vinnen en bovenstandige bek; plantenrijk water.',
    techniek: 'Dobbervissen ondiep langs riet en planten.',
    habitat: ['lake', 'canal', 'river', 'pond'], aas: ['Brood', 'Mais', 'Maden'], maanden: 'llghhghhhgll' },
  { naam: 'Serpeling', wet: 'Leuciscus leuciscus', soort: 'beschermd',
    kenmerken: 'Slank zilveren stromingsvisje met holle aarsvin; schoon, zuurstofrijk water.',
    techniek: T_BESCHERMD, habitat: ['stream', 'river'], aas: A.BESCHERMD, maanden: M.RARE_LOW },
  { naam: 'Sneep', wet: 'Chondrostoma nasus', soort: 'beschermd',
    kenmerken: 'Stromingsvis met scherpe, onderstandige bek (graast algen) en stompe snuit.',
    techniek: T_BESCHERMD, habitat: ['river'], aas: A.BESCHERMD, maanden: M.RARE_LOW },
  { naam: 'Snoek', wet: 'Esox lucius', soort: 'inheems',
    kenmerken: 'Langgerekte roofvis met platte "eendenbek" en ver naar achteren staande vinnen.',
    techniek: 'Kunstaas werpen, dood aasvis, vertical jiggen. Let op de gesloten tijd.',
    habitat: ['lake', 'pond', 'river', 'canal'], aas: ['Aasvisje', 'Spinnerbait', 'Jerkbait'], maanden: 'hhxxxhllhhhh' },
  { naam: 'Snoekbaars', wet: 'Sander lucioperca', soort: 'inheems',
    kenmerken: 'Slanke roofvis met hoektanden en gespikkelde, stekelige rugvin; troebel, dieper water.',
    techniek: 'Verticalen, slow-jiggen met shad, dood aasvisje bij de bodem.',
    habitat: ['lake', 'river', 'canal'], aas: ['Shad', 'Jighead', 'Plug'], maanden: 'hhhxxhhhhhhh' },
  { naam: 'Spiering', wet: 'Osmerus eperlanus', soort: 'inheems',
    kenmerken: 'Klein, doorschijnend zilveren trekvisje dat naar komkommer ruikt; vetvin.',
    techniek: 'Heel licht tuig met klein vislapje in de winter.',
    habitat: ['lake', 'river'], aas: ['Muggenlarven', 'Maden', 'Klein kunstaas'], maanden: 'gghgllllghhg' },
  { naam: 'Tiendoornige stekelbaars', wet: 'Pungitius pungitius', soort: 'inheems',
    kenmerken: 'Heel klein visje met negen à elf losse rugstekels; sloten en vennen.',
    techniek: 'Niet gericht bevist.', habitat: ['pond', 'canal', 'stream'], aas: ['Muggenlarven', 'Maden', 'Klein stukje worm'], maanden: 'llghhhhhhgll' },
  { naam: 'Vetje', wet: 'Leucaspius delineatus', soort: 'beschermd',
    kenmerken: 'Heel klein, slank karperachtige met glanzende zijstreep; stilstaand water.',
    techniek: T_BESCHERMD, habitat: ['pond', 'canal'], aas: A.BESCHERMD, maanden: M.RARE_LOW },
  { naam: 'Vlagzalm', wet: 'Thymallus thymallus', soort: 'beschermd',
    kenmerken: 'Zalmachtige met opvallend grote, gevlekte rugvin (vlag); zeer zeldzaam in NL.',
    techniek: T_BESCHERMD, habitat: ['stream', 'river'], aas: A.BESCHERMD, maanden: M.RARE_LOW },
  { naam: 'Winde', wet: 'Leuciscus idus', soort: 'inheems',
    kenmerken: 'Stevige witvis met hoog lijf, kleine bek en geelroze vinnen; trekt op in rivieren.',
    techniek: 'Feedervissen, drijvend brood, klein kunstaas.',
    habitat: ['river'], aas: ['Worm', 'Maden', 'Klein kunstaas', 'Mais'], maanden: 'llgxxhhhhgll' },
  { naam: 'Witvingrondel', wet: 'Romanogobio belingii', soort: 'inheems',
    kenmerken: 'Klein, slank bodemgrondeltje van grote rivieren met lange baarddraden; zeldzaam.',
    techniek: 'Niet gericht bevist.', habitat: ['river'], aas: ['Maden', 'Wormen', 'Insectenlarven'], maanden: 'llghhhhhhgll' },
  { naam: 'Zeeforel', wet: 'Salmo trutta trutta', soort: 'beschermd',
    kenmerken: 'Grote, zilveren zeevorm van de forel met x-vormige vlekken; trekt rivieren op.',
    techniek: T_BESCHERMD, habitat: ['river', 'canal'], aas: A.BESCHERMD, maanden: M.RARE_LOW },
  { naam: 'Zeelt', wet: 'Tinca tinca', soort: 'inheems',
    kenmerken: 'Donkergroen, gedrongen lijf met heel kleine schubben, rode oogjes en afgeronde vinnen.',
    techniek: 'Bodemvissen vroeg in de ochtend langs waterplanten.',
    habitat: ['pond', 'lake', 'canal'], aas: ['Mais', 'Maden', 'Wormen', 'Brood'], maanden: 'lllghhhhhgll' },
  { naam: 'Zeeprik', wet: 'Petromyzon marinus', soort: 'beschermd',
    kenmerken: 'Grootste prik; aalvormig met marmering en ronde zuigbek vol tandjes.',
    techniek: T_BESCHERMD, habitat: ['river'], aas: A.BESCHERMD, maanden: M.RARE_SPRING },
  { naam: 'Zilverkarper', wet: 'Hypophthalmichthys molitrix', soort: 'exoot',
    kenmerken: 'Grote, zilveren vis met laagstaande ogen; springt bij verstoring. Filtervoeder.',
    techniek: 'Lastig te vangen (filtervoeder); soms op fijn deeg/pellets.', habitat: ['river', 'lake'], aas: ['Pellets', 'Brood', 'Mais'], maanden: 'lllllgggglll' },
  { naam: 'Zonnebaars', wet: 'Lepomis gibbosus', soort: 'exoot',
    kenmerken: 'Rond, bont gekleurd baarsje met oranje buik en rood randje aan de kieuwflap. Invasief.',
    techniek: 'Licht tuig met worm of made; bijt vlot.',
    habitat: ['stream', 'river'], aas: ['Wormen', 'Maden', 'Insecten'], maanden: 'lllghhhhhgll' },
  { naam: 'Zwartbekgrondel', wet: 'Neogobius melanostomus', soort: 'exoot',
    kenmerken: 'Bodemgrondel met versmolten buikvinnen en zwarte vlek achter op de eerste rugvin. Zeer algemeen.',
    techniek: 'Bodemvissen met klein stukje worm of vis.', habitat: ['river', 'canal'], aas: ['Wormen', 'Maden', 'Insectenlarven'], maanden: 'gghhhhhhhhgg' },
  { naam: 'Zwarte dwergmeerval', wet: 'Ameiurus melas', soort: 'exoot',
    kenmerken: 'Kleine, donkere meerval met baarddraden en vetvin; nachtactief. Invasief.',
    techniek: 'Bodemvissen met worm in de avond.', habitat: ['pond', 'lake', 'canal'], aas: ['Wormen', 'Maden', 'Aasvisje'], maanden: 'lllghhhhhgll' },
];

// Curated overrides: substring in waternaam (lowercase) -> soortnamen.
// Matching: de MEEST SPECIFIEKE (langste) substring wint (zie species.js), dus
// 'ijsselmeer' overrulet 'ijssel', 'twentekanaal' overrulet 'kanaal', enz.
// Lijsten zijn per water via internet (visstand/sportvisserij-bronnen) geverifieerd.
const OVERRIDES = [
  // ===== Batch 1: grote rivieren (stroomminnende gemeenschap) =====
  ['maas', ['Barbeel', 'Kopvoorn', 'Winde', 'Roofblei', 'Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Alver', 'Europese meerval', 'Snoek', 'Paling', 'Karper', 'Zwartbekgrondel', 'Pos']],
  ['bergsche maas', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Roofblei', 'Snoek', 'Paling', 'Europese meerval', 'Karper', 'Bot', 'Zwartbekgrondel', 'Alver']],
  ['waal', ['Barbeel', 'Kopvoorn', 'Winde', 'Roofblei', 'Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Alver', 'Blauwneus', 'Donaubrasem', 'Europese meerval', 'Paling', 'Snoek', 'Karper', 'Zwartbekgrondel', 'Pos']],
  ['rijn', ['Barbeel', 'Kopvoorn', 'Winde', 'Roofblei', 'Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Alver', 'Blauwneus', 'Europese meerval', 'Paling', 'Zwartbekgrondel', 'Pos']],
  ['nederrijn', ['Barbeel', 'Winde', 'Kopvoorn', 'Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Roofblei', 'Alver', 'Paling', 'Snoek', 'Karper', 'Zwartbekgrondel', 'Pos']],
  ['lek', ['Barbeel', 'Winde', 'Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Roofblei', 'Paling', 'Snoek', 'Karper', 'Zwartbekgrondel', 'Pos']],
  ['ijssel', ['Snoek', 'Snoekbaars', 'Baars', 'Paling', 'Roofblei', 'Winde', 'Europese meerval', 'Brasem', 'Blankvoorn', 'Kolblei', 'Barbeel', 'Kopvoorn', 'Alver', 'Pos', 'Karper', 'Zwartbekgrondel']],
  ['merwede', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Roofblei', 'Snoek', 'Paling', 'Europese meerval', 'Karper', 'Spiering', 'Bot', 'Zwartbekgrondel', 'Alver']],
  // Benedenrivieren / getijde-zoetwater (langere match overrulet 'ijssel'/'rijn')
  ['hollandse ijssel', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Roofblei', 'Snoek', 'Paling', 'Karper', 'Bot', 'Zwartbekgrondel']],
  ['hollandsche ijssel', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Roofblei', 'Snoek', 'Paling', 'Karper', 'Bot', 'Zwartbekgrondel']],
  ['kromme rijn', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling']],
  ['oude rijn', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Ruisvoorn', 'Winde', 'Karper', 'Paling']],

  // ===== Batch 1: zijtakken & beken (stroomminnend, geen stilstaand-water-soorten) =====
  ['overijsselse vecht', ['Winde', 'Blankvoorn', 'Brasem', 'Baars', 'Snoekbaars', 'Roofblei', 'Snoek', 'Karper', 'Kopvoorn', 'Riviergrondel', 'Kolblei']],
  ['vecht', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling']],
  ['roer', ['Beekforel', 'Kopvoorn', 'Serpeling', 'Riviergrondel', 'Barbeel', 'Winde', 'Baars', 'Blankvoorn']],
  ['niers', ['Kopvoorn', 'Serpeling', 'Riviergrondel', 'Winde', 'Baars', 'Blankvoorn', 'Snoek', 'Brasem', 'Ruisvoorn']],
  ['berkel', ['Serpeling', 'Riviergrondel', 'Blankvoorn', 'Baars', 'Snoek', 'Winde', 'Kopvoorn', 'Brasem', 'Ruisvoorn']],
  ['dinkel', ['Serpeling', 'Riviergrondel', 'Blankvoorn', 'Baars', 'Snoek', 'Winde', 'Kopvoorn']],
  ['dommel', ['Serpeling', 'Riviergrondel', 'Blankvoorn', 'Baars', 'Snoek', 'Winde', 'Ruisvoorn', 'Brasem']],

  // ===== Batch 2: IJsselmeer, Markermeer, IJssel-delta & Randmeren (web-geverifieerd) =====
  // Grote meren: gedomineerd door pos, paling, snoekbaars, baars, spiering, brasem, bot
  ['ijsselmeer', ['Snoekbaars', 'Baars', 'Pos', 'Paling', 'Spiering', 'Brasem', 'Kolblei', 'Blankvoorn', 'Bot', 'Snoek', 'Zwartbekgrondel']],
  ['markermeer', ['Snoekbaars', 'Baars', 'Pos', 'Paling', 'Spiering', 'Brasem', 'Kolblei', 'Blankvoorn', 'Bot', 'Snoek', 'Zwartbekgrondel']],
  ['ijmeer', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Snoek', 'Pos', 'Paling', 'Roofblei']],
  // IJssel-delta: overgang rivier -> meer (rivier- én meersoorten)
  ['ketelmeer', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Roofblei', 'Snoek', 'Paling', 'Pos', 'Spiering', 'Zwartbekgrondel']],
  ['vossemeer', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Snoek', 'Paling', 'Pos', 'Zwartbekgrondel']],
  ['zwarte meer', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Winde', 'Roofblei', 'Ruisvoorn', 'Karper', 'Paling', 'Pos']],
  ['zwarte water', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Winde', 'Roofblei', 'Ruisvoorn', 'Karper', 'Paling']],
  // Veluwerandmeren: helder & plantenrijk -> veel snoek, ruisvoorn, zeelt
  ['drontermeer', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei', 'Pos']],
  ['veluwemeer', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei', 'Pos']],
  ['wolderwijd', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei', 'Pos']],
  ['nuldernauw', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['nijkerkernauw', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  // Zuidelijke Randmeren: roofblei terug, veel snoek/baars/karper
  ['gooimeer', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Roofblei', 'Karper', 'Ruisvoorn', 'Paling', 'Kolblei', 'Pos']],
  ['eemmeer', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Roofblei', 'Karper', 'Ruisvoorn', 'Paling', 'Kolblei', 'Pos']],

  // ===== Batch 3: Fryslân & het noorden (web-geverifieerd) =====
  // Friese boezemmeren: brasem-gedomineerd, rijk aan witvis + roofvis
  ['sneekermeer', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['tjeukemeer', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['slotermeer', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['heegermeer', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['fluessen', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['bergumermeer', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['pikmeer', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['grote wielen', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  // Noordelijke scheepvaartkanalen (Fryslân/Groningen)
  ['prinses margrietkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Winde', 'Kolblei', 'Snoek', 'Paling', 'Pos', 'Roofblei']],
  ['van starkenborgh', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Winde', 'Kolblei', 'Snoek', 'Paling', 'Pos', 'Roofblei']],
  ['eemskanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Winde', 'Kolblei', 'Snoek', 'Paling', 'Pos']],
  // Groningen/Drenthe: ondiepe meren
  ['zuidlaardermeer', ['Snoek', 'Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Winde']],
  ['paterswoldsemeer', ['Brasem', 'Blankvoorn', 'Snoek', 'Baars', 'Snoekbaars', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  // Lauwersmeer: voormalige zeearm met brak-invloed via de Waddenzee -> + spiering + bot
  ['lauwersmeer', ['Snoekbaars', 'Baars', 'Snoek', 'Brasem', 'Blankvoorn', 'Winde', 'Karper', 'Paling', 'Spiering', 'Bot', 'Ruisvoorn']],

  // ===== Batch 4: Noord-Holland (web-geverifieerd) =====
  // Noordzeekanaal: half zout/half zoet bij IJmuiden -> zee- én zoetwatersoorten
  ['noordzeekanaal', ['Snoekbaars', 'Baars', 'Snoek', 'Paling', 'Brasem', 'Blankvoorn', 'Kolblei', 'Karper', 'Bot', 'Diklipharder', 'Dunlipharder', 'Spiering', 'Zwartbekgrondel']],
  // Amsterdam-Rijnkanaal: rijk roofvis-/witviskanaal (overrulet 'amsterdam' en 'kanaal')
  ['amsterdam-rijnkanaal', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Roofblei', 'Snoek', 'Karper', 'Ruisvoorn', 'Paling', 'Pos', 'Europese meerval', 'Zwartbekgrondel']],
  // NH-meren
  ['alkmaardermeer', ['Snoek', 'Snoekbaars', 'Brasem', 'Baars', 'Blankvoorn', 'Paling', 'Alver', 'Pos', 'Ruisvoorn', 'Karper']],
  ['uitgeestermeer', ['Snoek', 'Snoekbaars', 'Brasem', 'Baars', 'Blankvoorn', 'Paling', 'Alver', 'Pos', 'Ruisvoorn', 'Karper']],
  ['amstelmeer', ['Snoekbaars', 'Snoek', 'Baars', 'Brasem', 'Blankvoorn', 'Pos', 'Paling', 'Bot', 'Ruisvoorn', 'Karper']],
  ['amstel', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Karper', 'Paling', 'Pos', 'Kolblei']],

  // ===== Batch 5: Utrechtse & Zuid-Hollandse (veen)plassen (web-geverifieerd) =====
  // Heldere/plantenrijke veenplassen: veel snoek, baars, ruisvoorn, zeelt
  ['vinkeveen', ['Snoek', 'Snoekbaars', 'Baars', 'Zeelt', 'Ruisvoorn', 'Karper', 'Brasem', 'Blankvoorn', 'Paling']],
  ['loosdrecht', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['nieuwkoop', ['Ruisvoorn', 'Brasem', 'Karper', 'Snoek', 'Snoekbaars', 'Baars', 'Blankvoorn', 'Zeelt', 'Paling']],
  // Reeuwijk: troebeler -> brasem/snoekbaars-dominant, minder ruisvoorn
  ['reeuwijk', ['Brasem', 'Snoekbaars', 'Snoek', 'Baars', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Paling']],
  ['kagerplas', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Ruisvoorn', 'Paling', 'Kolblei']],
  ['braassem', ['Snoek', 'Baars', 'Snoekbaars', 'Europese meerval', 'Karper', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Paling']],
  ['westeinder', ['Baars', 'Snoek', 'Snoekbaars', 'Karper', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Paling', 'Kolblei']],
  ['rottemeren', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Paling']],
  ['kralingse', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Paling', 'Ruisvoorn']],

  // ===== Batch 6: Zuidwest / Zeeland-delta (web-geverifieerd) =====
  // Zoete getijdenwateren: brasem/snoekbaars-gedomineerd, + bot/spiering via de Kier
  ['haringvliet', ['Brasem', 'Snoekbaars', 'Blankvoorn', 'Baars', 'Karper', 'Paling', 'Winde', 'Snoek', 'Europese meerval', 'Kolblei', 'Roofblei', 'Bot', 'Spiering', 'Zwartbekgrondel']],
  ['hollands diep', ['Snoekbaars', 'Snoek', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Karper', 'Paling', 'Europese meerval', 'Roofblei', 'Bot', 'Zwartbekgrondel']],
  ['biesbosch', ['Snoek', 'Snoekbaars', 'Baars', 'Europese meerval', 'Brasem', 'Blankvoorn', 'Winde', 'Karper', 'Kolblei', 'Roofblei', 'Paling']],
  // Volkerak-Zoommeer: nu zoet (na afsluiting) -> snoek/kolblei-type
  ['volkerak', ['Snoekbaars', 'Snoek', 'Baars', 'Brasem', 'Kolblei', 'Blankvoorn', 'Karper', 'Paling', 'Roofblei', 'Pos', 'Zwartbekgrondel']],
  ['zoommeer', ['Snoekbaars', 'Snoek', 'Baars', 'Brasem', 'Kolblei', 'Blankvoorn', 'Karper', 'Paling', 'Roofblei', 'Pos']],
  // Brak/zout: alleen euryhaliene soorten uit onze (zoetwater)database
  ['veerse meer', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering']],
  ['grevelingen', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling']],
  ['oosterschelde', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Zeeforel']],
  ['westerschelde', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering']],

  // ===== Batch 7: Zuid-Holland (getijderivieren, Rotterdam & plassen; web-geverifieerd) =====
  // Oude/Nieuwe Maas: getijde-witvismekka + sterke snoekbaars, brak in de havens
  ['oude maas', ['Snoekbaars', 'Baars', 'Snoek', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Kopvoorn', 'Karper', 'Paling', 'Roofblei', 'Bot', 'Dunlipharder', 'Zwartbekgrondel', 'Alver']],
  ['nieuwe maas', ['Snoekbaars', 'Baars', 'Snoek', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Karper', 'Paling', 'Roofblei', 'Bot', 'Dunlipharder', 'Zwartbekgrondel', 'Alver']],
  ['spui', ['Snoekbaars', 'Baars', 'Snoek', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Karper', 'Paling', 'Bot', 'Zwartbekgrondel']],
  // Nieuwe Waterweg: monding, vrijwel zout -> alleen euryhaliene soorten
  ['nieuwe waterweg', ['Bot', 'Dunlipharder', 'Diklipharder', 'Paling', 'Spiering', 'Zwartbekgrondel']],
  // ZH-meren, verbindings- en boezemwateren
  ['brielse meer', ['Snoekbaars', 'Snoek', 'Baars', 'Brasem', 'Blankvoorn', 'Karper', 'Paling', 'Ruisvoorn', 'Kolblei', 'Pos']],
  ['bernisse', ['Blankvoorn', 'Brasem', 'Karper', 'Paling', 'Snoek', 'Snoekbaars', 'Baars', 'Ruisvoorn']],
  ['schie', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Karper', 'Ruisvoorn', 'Paling', 'Kolblei']],
  ['vliet', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Karper', 'Ruisvoorn', 'Paling', 'Kolblei']],
  ['vlietland', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Paling']],

  // ===== Batch 8: Brabant & Limburg binnenland (web-geverifieerd) =====
  // Maasplassen: grindgaten langs de Maas -> stilstaand, veel karper/snoek/zeelt (geen barbeel)
  ['maasplas', ['Karper', 'Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Zeelt', 'Blankvoorn', 'Ruisvoorn', 'Alver', 'Pos', 'Paling', 'Winde']],
  ['boschmolenplas', ['Karper', 'Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Zeelt', 'Blankvoorn', 'Ruisvoorn', 'Pos', 'Paling']],
  ['asseltse plassen', ['Karper', 'Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Zeelt', 'Blankvoorn', 'Ruisvoorn', 'Pos', 'Paling', 'Winde']],
  // Zuidelijke scheepvaartkanalen: baars/blankvoorn-gedomineerd
  ['zuid-willemsvaart', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Pos', 'Paling', 'Ruisvoorn', 'Zeelt', 'Winde', 'Kolblei', 'Europese meerval']],
  ['julianakanaal', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Pos', 'Paling', 'Kolblei', 'Winde', 'Europese meerval']],
  ['lateraalkanaal', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Pos', 'Paling', 'Kolblei', 'Winde']],
  ['wilhelminakanaal', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Pos', 'Paling', 'Ruisvoorn', 'Zeelt', 'Kolblei']],
  ['maas-waalkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Winde', 'Kolblei', 'Snoek', 'Paling', 'Pos']],
  // Brabantse recreatieplassen
  ['galderse meren', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],

  // ===== Batch 9: gebruikerslijst (regio-toegewezen + deels web-geverifieerd) =====
  // Drenthe/Groningen beken, diepen & boezem
  ['drentsche aa', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling']],
  ['drentse aa', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling']],
  ['dwarsdiep', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['briltilsterdiep', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['drentsche hoofdvaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['oldambtmeer', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Zeelt', 'Ruisvoorn', 'Paling', 'Pos']],
  ['blauwe stad', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Zeelt', 'Ruisvoorn', 'Paling', 'Pos']],
  // Fryslân
  ['bergumer mar', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['burgumer mar', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['burgumermeer', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['dokkumer ee', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  // Overijssel (Wieden) veenplassen
  ['beulakerwijde', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei', 'Pos']],
  ['dwarsgracht', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['coevorder vecht', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling']],
  // Utrecht/Noord-Holland veenplassen & vaarten
  ['abcoudermeer', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['ankeveense', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['botshol', ['Snoek', 'Zeelt', 'Ruisvoorn', 'Baars', 'Brasem', 'Blankvoorn', 'Paling', 'Karper']],
  ['andijkervaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['afwateringskanaal den helder', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Paling', 'Bot', 'Pos']],
  // Amsterdam IJ-boezem
  ['binnen-ij', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Snoek', 'Pos', 'Paling', 'Roofblei']],
  ['buiten-ij', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Snoek', 'Pos', 'Paling', 'Roofblei']],
  // Zuid-Holland veenplassen, boezem & kanalen
  ['aarlanderveense', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['aarkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['delflandboezem', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  // Gelderse/Bommelerwaard rivieren & kanalen
  ['afgedamde maas', ['Snoekbaars', 'Snoek', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Roofblei', 'Karper', 'Paling', 'Europese meerval', 'Zwartbekgrondel']],
  ['amerongse', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Winde', 'Snoek', 'Karper', 'Paling', 'Kolblei', 'Roofblei']],
  ['betuwekanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Winde', 'Kolblei', 'Snoek', 'Paling', 'Pos']],
  // Getijde-zoetwater (delta-kil, benedenloop)
  ['amer', ['Snoekbaars', 'Baars', 'Snoek', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Karper', 'Paling', 'Europese meerval', 'Bot', 'Zwartbekgrondel']],
  ['bakkerskil', ['Snoek', 'Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Winde', 'Karper', 'Paling', 'Europese meerval', 'Kolblei']],
  // Noord-Brabant beken, rivieren & kanalen
  ['aadal', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Serpeling', 'Ruisvoorn', 'Karper', 'Paling']],
  ['dieze', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Winde', 'Ruisvoorn', 'Karper', 'Paling', 'Kolblei']],
  ['donge', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Winde', 'Ruisvoorn', 'Karper', 'Paling']],
  ['beatrixkanaal', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Pos', 'Paling', 'Ruisvoorn', 'Zeelt', 'Winde', 'Kolblei']],
  ['drongelens kanaal', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Pos', 'Paling', 'Ruisvoorn', 'Zeelt', 'Winde', 'Kolblei']],
  ['binnenschelde', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Paling']],
  // Zout/brak (alleen euryhaliene soorten uit onze database)
  ['amelander gat', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering']],
  ['dollard', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering']],

  // ===== Batch 10: gebruikerslijst E–H (regio-toegewezen; zout apart) =====
  // Grensmaas: snelstromend grind -> uitgesproken stroomminnende gemeenschap
  ['grensmaas', ['Barbeel', 'Kopvoorn', 'Serpeling', 'Winde', 'Riviergrondel', 'Alver', 'Baars', 'Blankvoorn', 'Snoekbaars', 'Roofblei', 'Europese meerval']],
  // Utrecht/Eemland rivieren & kanalen
  ['eemkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Winde', 'Kolblei', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['eem', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Winde', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['gein', ['Snoek', 'Baars', 'Blankvoorn', 'Brasem', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Snoekbaars']],
  // Flevoland vaarten
  ['hoge vaart', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Pos', 'Paling', 'Ruisvoorn', 'Zeelt', 'Winde', 'Kolblei']],
  // Randmeer-baaien / strandplassen bij het Eemmeer & IJsselmeer
  ['erkemedermeer', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Roofblei', 'Ruisvoorn', 'Karper', 'Paling']],
  ['erkemederstrand', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Karper', 'Paling']],
  ['enkhuizerzand', ['Snoekbaars', 'Baars', 'Pos', 'Paling', 'Spiering', 'Brasem', 'Blankvoorn', 'Kolblei', 'Bot', 'Snoek']],
  ['gouwzee', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Snoek', 'Pos', 'Paling', 'Ruisvoorn', 'Bot']],
  // Noord-Holland recreatieplassen & polders
  ['gaasperplas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['geestmerambacht', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['heemskerkse plas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['eilandspolder', ['Snoek', 'Baars', 'Blankvoorn', 'Brasem', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Bittervoorn']],
  ['hoornse vaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  // Zuid-Holland waterlopen & plassen
  ['gantel', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Karper', 'Paling', 'Kolblei']],
  ['gouderakse', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  // Utrecht/Gelderland heide- & recreatieplassen (voedselarm, helder)
  ['henschotermeer', ['Baars', 'Snoek', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Brasem', 'Paling']],
  // Groningen/Drenthe beken, kanalen & stadsmeren
  ['hunze', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['hoendiep', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['havenkanaal assen', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling']],
  ['hoornse meer', ['Brasem', 'Blankvoorn', 'Snoek', 'Baars', 'Snoekbaars', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['hornse meer', ['Brasem', 'Blankvoorn', 'Snoek', 'Baars', 'Snoekbaars', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  // Fryslân natuur & vaarten
  ['houtwiel', ['Snoek', 'Baars', 'Blankvoorn', 'Brasem', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['helomavaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['groote wielen', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['grote wielen (rosmalen)', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  // Getijde-zoetwater / delta-zijwateren
  ['hollandsch diep', ['Snoekbaars', 'Snoek', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Karper', 'Paling', 'Europese meerval', 'Roofblei', 'Bot', 'Zwartbekgrondel']],
  ['haringvlietboezem', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Karper', 'Paling', 'Kolblei']],
  // Zout/brak (alleen euryhaliene soorten uit onze database)
  ['eems', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering']],
  ['hellegatsplaten', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering']],
  ['haringvlietdam', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering', 'Zeeforel']],

  // ===== Batch 11: gebruikerslijst I–N (regio-toegewezen; zout apart) =====
  // Rivieren & riviertakken
  ['linge', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei', 'Roofblei']],
  ['mark', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Winde', 'Ruisvoorn', 'Karper', 'Paling', 'Kolblei']],
  ['de noord', ['Snoekbaars', 'Baars', 'Snoek', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Roofblei', 'Karper', 'Paling', 'Bot', 'Zwartbekgrondel']],
  ['meppelerdiep', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Winde', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['lunterse beek', ['Blankvoorn', 'Baars', 'Riviergrondel', 'Serpeling', 'Snoek', 'Brasem', 'Ruisvoorn']],
  ['loppersumsterdiep', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling']],
  // Kanalen
  ['ijsselkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Winde', 'Kolblei', 'Snoek', 'Paling', 'Pos', 'Roofblei']],
  ['ijssel-rijnkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Winde', 'Kolblei', 'Snoek', 'Paling', 'Pos', 'Roofblei']],
  ['kanaal almelo', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Winde', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos', 'Kolblei']],
  ['kanaal door voorne', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['kanaal van deurne', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['kanaal van steenenhoek', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Karper', 'Paling', 'Kolblei']],
  ['kanaal wessem', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Pos', 'Paling', 'Ruisvoorn', 'Zeelt', 'Winde', 'Kolblei']],
  ['koevorderkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['gent-terneuzen', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Paling', 'Pos', 'Kolblei', 'Winde', 'Bot']],
  ['krimpenerwaard', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['kalenbergergracht', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['markkanaal', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Pos', 'Paling', 'Ruisvoorn', 'Zeelt', 'Winde', 'Kolblei']],
  ['middelburgs', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['noordervaart', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['noord-hollands kanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Winde', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei', 'Pos']],
  ['noordhollands kanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Winde', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei', 'Pos']],
  // Friese meren & wielen
  ['langweerderwielen', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['leijen', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  // Groningen/Drenthe meren
  ['leekstermeer', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  // Noord-Holland meren/plassen & baaien
  ['kinselmeer', ['Snoek', 'Baars', 'Blankvoorn', 'Brasem', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Snoekbaars']],
  ['kooimeer', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  // Utrecht/ZH veenplassen
  ['langeraarse', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['loenderveense', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  // Getijde-zoetwater (delta)
  ['nieuwe diep', ['Snoekbaars', 'Baars', 'Snoek', 'Brasem', 'Blankvoorn', 'Paling', 'Bot', 'Pos', 'Ruisvoorn', 'Kolblei']],
  // Zout/brak (alleen euryhaliene soorten uit onze database)
  ['krabbenkreek', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering']],
  ['krammer', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering']],
  ['lutjestrand', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering']],
  ['leurse haven', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Paling', 'Ruisvoorn', 'Karper']],

  // ===== Batch 12: gebruikerslijst M–P (veel recreatieplassen; regio-toegewezen) =====
  // Grote rivieren / riviertakken
  ['pannerdensch kanaal', ['Barbeel', 'Kopvoorn', 'Winde', 'Roofblei', 'Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Alver', 'Europese meerval', 'Paling', 'Zwartbekgrondel', 'Pos']],
  ['neder-rijn', ['Barbeel', 'Winde', 'Kopvoorn', 'Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Roofblei', 'Alver', 'Paling', 'Snoek', 'Karper', 'Zwartbekgrondel', 'Pos']],
  ['oude ijssel', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Winde', 'Ruisvoorn', 'Karper', 'Paling', 'Kolblei', 'Roofblei', 'Riviergrondel']],
  ['oude waal', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  // Uiterwaard-/grindplassen langs de rivieren
  ['mookerplas', ['Karper', 'Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Zeelt', 'Blankvoorn', 'Ruisvoorn', 'Alver', 'Pos', 'Paling', 'Winde']],
  ['gouden ham', ['Karper', 'Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Zeelt', 'Blankvoorn', 'Ruisvoorn', 'Alver', 'Pos', 'Paling', 'Winde']],
  ['lithse ham', ['Snoekbaars', 'Baars', 'Snoek', 'Brasem', 'Blankvoorn', 'Winde', 'Karper', 'Ruisvoorn', 'Paling', 'Kolblei', 'Roofblei']],
  ['slijk-ewijk', ['Snoekbaars', 'Baars', 'Snoek', 'Brasem', 'Blankvoorn', 'Winde', 'Karper', 'Ruisvoorn', 'Paling', 'Kolblei', 'Roofblei']],
  // Natuur-veenplassen & vaarten (NH/Utrecht)
  ['naardermeer', ['Snoek', 'Zeelt', 'Ruisvoorn', 'Baars', 'Brasem', 'Blankvoorn', 'Paling', 'Karper']],
  ['naardertrekvaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['nauernasche vaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei', 'Pos']],
  ['poldervaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['pettemervaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Paling', 'Ruisvoorn', 'Bot', 'Pos']],
  ['kievitsbuurten', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['vuntus', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['tienhovense', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['wijde aa', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['starrevaart', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  // Groningen/Drenthe diepen & beken
  ['noorddiep', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['peizerdiep', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling']],
  ['midwolderplas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['pieterplas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['engelgaarde', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  // Veluwerandmeer-stranden
  ['putterwijd', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei', 'Pos']],
  ['strand nulde', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Pos']],
  ['strand horst', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Pos']],
  ['zeumeren', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  // Diepe zandwin-/recreatieplassen (helder -> baars/snoek/karper/zeelt)
  ['delftse hout', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['bussloo', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['spaarnwoude', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['aquabest', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['ijzeren man', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['berkendonk', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['rauwbraken', ['Baars', 'Snoek', 'Blankvoorn', 'Brasem', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['toolenburg', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['haarsteegse wiel', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  // Brabantse vennen/moeren & overig kanaal
  ['putse moer', ['Baars', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Snoek', 'Karper', 'Paling']],
  ['philipskanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],

  // ===== Batch 13: gebruikerslijst Q–Z (rondt het alfabet af; regio-toegewezen) =====
  // Fryslân: meren, poelen & kanalen
  ['scharsterrijn', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['terhornster', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['terhernster', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['terkaplester', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['tjeukermeer', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['harinxmakanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['zuidlaardervaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  // Groningen/Drenthe/Overijssel: diepen, vaarten & veen
  ['reitdiep', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Paling', 'Ruisvoorn', 'Bot', 'Pos', 'Winde']],
  ['westerwoldse aa', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Paling', 'Ruisvoorn', 'Zeelt', 'Winde', 'Bot']],
  ['steenwijkerdiep', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['rottige meente', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['weerribben', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  // IJssel-delta / getijde-zoetwater
  ['ramsdiep', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Snoek', 'Paling', 'Pos', 'Zwartbekgrondel']],
  ['schokkerhaven', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Snoek', 'Paling', 'Pos', 'Zwartbekgrondel']],
  ['wantij', ['Snoekbaars', 'Baars', 'Snoek', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Karper', 'Paling', 'Europese meerval', 'Bot', 'Zwartbekgrondel']],
  // Noord-Holland: rivieren, vaarten, polders, Noordzeekanaal-zijkanalen
  ['zaan', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Paling', 'Kolblei', 'Bot', 'Pos']],
  ['spaarne', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei', 'Bot']],
  ['weespertrekvaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['wijde wormer', ['Snoek', 'Baars', 'Blankvoorn', 'Brasem', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Snoekbaars']],
  ['jisperveld', ['Snoek', 'Baars', 'Blankvoorn', 'Brasem', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Bittervoorn']],
  ['zijkanaal', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Snoek', 'Paling', 'Pos', 'Bot']],
  ['sloterplas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['sloterwijd', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  // Utrecht/Gelderland: kanalen & weteringen
  ['valleiakanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['valleikanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['veluws kanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['veluwsche wetering', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling']],
  // Zuid-Holland: boezem, vaarten, rivieren & plassen
  ['ringvaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['de rotte', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['zederikkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['vlaardingervaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['vlaardingse vaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['roelofsarendsveense', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['rozenburgse plas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['zevenhuizerplas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['zwemlust', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['wijde blik', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  // Noord-Brabant: rivieren, vaarten & Maasplassen
  ['steenbergse vliet', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Paling', 'Ruisvoorn', 'Zeelt', 'Karper', 'Kolblei']],
  ['roode vaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['tongelreep', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Serpeling', 'Ruisvoorn', 'Karper', 'Paling']],
  ['zandmeren', ['Karper', 'Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Zeelt', 'Blankvoorn', 'Ruisvoorn', 'Alver', 'Pos', 'Paling', 'Winde']],
  // Rivier-/havenwateren (rond de Waal/Rijn)
  ['waalhaven', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Paling', 'Bot', 'Zwartbekgrondel', 'Pos']],
  ['waalkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Winde', 'Ruisvoorn', 'Karper', 'Paling', 'Kolblei']],
  // Duinmeren / natuur
  ['quackjeswater', ['Baars', 'Snoek', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Paling', 'Brasem']],
  // Zout/brak (alleen euryhaliene soorten uit onze database)
  ['quackgors', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering']],
  ['quarleshaven', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering']],

  // ===== Batch 14: gebruikerslijst (grote wateren, aanvulling; regio-toegewezen) =====
  // Noord-Holland: vaarten, plassen & polders
  ['aagtendijk', ['Snoek', 'Baars', 'Blankvoorn', 'Brasem', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Snoekbaars']],
  ['aalsmeerderwegvaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['aalsmeerderplassen', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['akkersloot', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['alphenkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['amstel-drechtkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['bosbaan', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['buiten-gouw', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['buitenhuizerplas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['damsche vaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['egboetswater', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['haarlemmertrekvaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['noorder ijplas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['spiegelplas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['vijfhuizerplas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['weesperkarspel', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['hoornse hop', ['Snoekbaars', 'Baars', 'Pos', 'Paling', 'Brasem', 'Blankvoorn', 'Kolblei', 'Bot', 'Snoek', 'Spiering']],
  // Fryslân: meren, vaarten & diepen
  ['brekken', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Winde', 'Ruisvoorn', 'Zeelt', 'Kolblei', 'Paling', 'Pos']],
  ['de deelen', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['de leyen', ['Brasem', 'Blankvoorn', 'Snoekbaars', 'Baars', 'Snoek', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['de murk', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling']],
  ['deelenkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['bontebokvaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['koningsdiep', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['kuinder', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling']],
  ['smalle ee', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['woudfennen', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  // Groningen/Drenthe: diepen, maren, kanalen & beken
  ['damsterdiep', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['emmakanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling']],
  ['muntkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling']],
  ['noorderdiep', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling']],
  ['loppersumstermaar', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling']],
  ['stadskanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['ter apelkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling']],
  ['verbindingskanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling']],
  ['winschoterdiep', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['hoogeveense vaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['oude diep', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling']],
  ['oude vaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  // Overijssel/Wieden & Twente
  ['de wieden', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei', 'Pos']],
  ['belterwijde', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['bovenwijde', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['schutsloterwijde', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['vollenhoverkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['vollenhovermeer', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei', 'Pos']],
  ['almelose kanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['almelose aa', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling']],
  ['overijssels kanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['zwolsche diep', ['Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Snoek', 'Paling', 'Pos', 'Zwartbekgrondel']],
  ['regge', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling', 'Snoekbaars']],
  ['slinge', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Serpeling', 'Ruisvoorn', 'Karper', 'Paling']],
  // Gelderland/Veluwe/Vallei
  ['apeldoorns kanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['barneveldse beek', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling']],
  ['schuitenbeek', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling']],
  ['harderbroek', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['glindhorster', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['nevelhorst', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['velperbroek', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['joppe', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['arkemheen', ['Snoek', 'Baars', 'Blankvoorn', 'Brasem', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Snoekbaars']],
  ['mastenbroek', ['Snoek', 'Baars', 'Blankvoorn', 'Brasem', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Snoekbaars']],
  ['hamalandkanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  // Utrecht/Zuid-Holland: kanalen, boezem, rivieren & plassen
  ['leidsche rijn', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Winde', 'Karper', 'Paling', 'Kolblei']],
  ['leidschendam', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['lingekanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Winde', 'Ruisvoorn', 'Karper', 'Paling', 'Kolblei']],
  ['boezem van delfland', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['boezem van rijnland', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['stadsboezem rotterdam', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['giessen', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Winde', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['binnenbedijkte maas', ['Snoek', 'Snoekbaars', 'Baars', 'Brasem', 'Blankvoorn', 'Kolblei', 'Winde', 'Karper', 'Paling', 'Ruisvoorn']],
  ['bergse voorplas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['bergse achterplas', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['klinkenberger', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling', 'Pos']],
  ['krimpenerhout', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['willem-alexander baan', ['Baars', 'Snoek', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['zuidplas', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['zwet', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  // Noord-Brabant/Limburg: beken, kanalen & Maasplassen
  ['essche stroom', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Serpeling', 'Ruisvoorn', 'Karper', 'Paling']],
  ['geestersche stroom', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling']],
  ['goorloop', ['Blankvoorn', 'Baars', 'Snoek', 'Brasem', 'Winde', 'Riviergrondel', 'Ruisvoorn', 'Karper', 'Paling']],
  ['helmond', ['Baars', 'Blankvoorn', 'Brasem', 'Snoekbaars', 'Snoek', 'Pos', 'Paling', 'Ruisvoorn', 'Zeelt', 'Winde', 'Kolblei']],
  ['neerbeek', ['Serpeling', 'Riviergrondel', 'Kopvoorn', 'Blankvoorn', 'Baars', 'Snoek', 'Winde', 'Ruisvoorn', 'Paling']],
  ['swalm', ['Beekforel', 'Serpeling', 'Riviergrondel', 'Kopvoorn', 'Blankvoorn', 'Baars', 'Winde', 'Snoek']],
  ['tungelroyse', ['Serpeling', 'Riviergrondel', 'Kopvoorn', 'Blankvoorn', 'Baars', 'Snoek', 'Winde', 'Ruisvoorn', 'Paling']],
  ['engelermeer', ['Karper', 'Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Zeelt', 'Blankvoorn', 'Ruisvoorn', 'Alver', 'Pos', 'Paling']],
  ['kraaijenbergse', ['Karper', 'Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Zeelt', 'Blankvoorn', 'Ruisvoorn', 'Alver', 'Pos', 'Paling', 'Winde']],
  ['maasarm asselt', ['Karper', 'Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Zeelt', 'Blankvoorn', 'Ruisvoorn', 'Alver', 'Pos', 'Paling', 'Winde']],
  ['maasarm oijen', ['Karper', 'Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Zeelt', 'Blankvoorn', 'Ruisvoorn', 'Alver', 'Pos', 'Paling', 'Winde']],
  ['vierlingsbeekse', ['Karper', 'Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Zeelt', 'Blankvoorn', 'Ruisvoorn', 'Pos', 'Paling', 'Winde']],
  ['de flaes', ['Baars', 'Snoek', 'Blankvoorn', 'Ruisvoorn', 'Zeelt', 'Paling', 'Brasem']],
  // Delta / brak-zoet & zout
  ['woensdrechtse kil', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Snoek', 'Paling', 'Ruisvoorn', 'Zeelt', 'Kolblei']],
  ['sloehaven', ['Bot', 'Diklipharder', 'Dunlipharder', 'Paling', 'Spiering']],

  // ===== Batch 15: Groene Hart / Zuid-Holland (uit de GHV-visrechtenlijst; alleen de benoemde
  // wateren, regio-toegewezen: veenpolders -> snoek, baars, snoekbaars, witvis, paling) =====
  // Brede vaarten, kanalen en boezems
  ['gouwe', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  // 'gouwekanaal' bevat het woord 'kanaal' dat (langer dan 'gouwe') anders de algemene lijst zou geven
  ['gouwekanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['wiericke', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['breevaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['lange weidse boezem', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling', 'Kolblei']],
  ['de grecht', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['stolwijkse vaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['poeldijkse vaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['loosduinsevaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['rijswijkse waterweg', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Snoekbaars', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['benthuizervaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['gelderswoudsevaart', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  ['gooiwatering', ['Brasem', 'Blankvoorn', 'Baars', 'Snoek', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],
  // Plassen en vijvers
  ['grote dobbe', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['tedingerbroekplas', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['ypenburgse bosplas', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['heemraadswater', ['Snoek', 'Baars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['broekvelden', ['Snoek', 'Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Karper', 'Ruisvoorn', 'Zeelt', 'Paling']],
  ['fortgracht', ['Baars', 'Snoek', 'Blankvoorn', 'Brasem', 'Ruisvoorn', 'Zeelt', 'Karper', 'Paling']],

  // ===== Generieke vangnetten (langere/specifiekere matches gaan altijd vóór) =====
  ['amsterdam', ['Baars', 'Snoekbaars', 'Brasem', 'Blankvoorn', 'Snoek', 'Paling', 'Pos', 'Kolblei', 'Ruisvoorn', 'Karper']],
  ['kanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Winde', 'Kolblei']],
  ['twentekanaal', ['Brasem', 'Blankvoorn', 'Baars', 'Snoekbaars', 'Winde', 'Snoek']],
];

// Prefix-tekentjes voor de omschrijving (zodat 'soort' ook zichtbaar is in oudere views)
const PREFIX = { beschermd: '🔒 Beschermd. ', exoot: '⚠️ Exoot. ', inheems: '' };

function run() {
  const werk = () => {
    db.exec('DELETE FROM species_months; DELETE FROM species_baits; DELETE FROM water_species_overrides; DELETE FROM species;');

    const insSpecies = db.prepare(
      `INSERT INTO species (naam_nl, naam_wetenschappelijk, omschrijving, technieken, habitat_types, afbeelding)
       VALUES (@naam, @wet, @omschrijving, @technieken, @habitat, @afbeelding)`
    );
    const insBait = db.prepare('INSERT INTO species_baits (species_id, aas) VALUES (?, ?)');
    const insMonth = db.prepare('INSERT INTO species_months (species_id, maand, kans) VALUES (?, ?, ?)');
    const insOverride = db.prepare('INSERT INTO water_species_overrides (water_match, species_naam) VALUES (?, ?)');

    for (const s of SPECIES) {
      if (s.maanden.length !== 12) throw new Error(`Soort "${s.naam}" heeft ${s.maanden.length} maanden i.p.v. 12`);
      const info = insSpecies.run({
        naam: s.naam,
        wet: s.wet,
        omschrijving: (PREFIX[s.soort] || '') + s.kenmerken,
        technieken: s.techniek,
        habitat: JSON.stringify(s.habitat),
        afbeelding: IMAGES[s.naam] || null,
      });
      const id = info.lastInsertRowid;
      for (const a of (s.aas || [])) insBait.run(id, a);
      for (let m = 0; m < 12; m++) {
        const code = s.maanden[m];
        if (!KANS[code]) throw new Error(`Onbekende kanscode "${code}" bij ${s.naam}`);
        insMonth.run(id, m + 1, KANS[code]);
      }
    }

    for (const [match, soorten] of OVERRIDES) {
      for (const naam of soorten) insOverride.run(match, naam);
    }
  };

  db.exec('BEGIN');
  try { werk(); db.exec('COMMIT'); }
  catch (e) { db.exec('ROLLBACK'); throw e; }

  const aantal = db.prepare('SELECT COUNT(*) AS n FROM species').get().n;
  const metFoto = db.prepare('SELECT COUNT(*) AS n FROM species WHERE afbeelding IS NOT NULL').get().n;
  console.log(`Seed klaar: ${aantal} vissoorten (${metFoto} met foto), ${OVERRIDES.length} water-overrides.`);
}

run();
