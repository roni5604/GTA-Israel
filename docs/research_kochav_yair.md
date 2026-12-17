# Kochav Yair - Tzur Yigal: look-and-places research beyond OpenStreetMap (Dec 2026)

How to read this: every line ends with its source key. "INFERRED" = my reading of photos or of numbers, not a statement in a source. "OSM" = our own extract `data/ky.osm` (used here only for coordinates and counts).
Photo descriptions come from 78 Wikimedia Commons photos I looked at (2005-2026); reference thumbnails are in the scratchpad only, nothing was added to the project.

Source keys
- HW https://he.wikipedia.org/wiki/כוכב_יאיר_צור_יגאל | EW https://en.wikipedia.org/wiki/Kokhav_Ya'ir | SH https://he.wikipedia.org/wiki/פארק_שמיר | YR https://he.wikipedia.org/wiki/יער_הרקפות
- CAL (2011) https://www.calcalist.co.il/real_estate/articles/0,7340,L-3518988,00.html | WAL (2022) https://mekomi.walla.co.il/item/3536790 | HOM https://www.homee.co.il/כוכב-יאיר-צור-יגאל/
- NC https://www.nadlancenter.co.il/article/12066 | GL (2015) https://www.globes.co.il/news/article.aspx?did=1001046445 | TC (2016) https://www.tcity.co.il/200-יחידות-חדשות-בצור-יגאל-ראש-המועצה-המק/
- YN (2006) https://www.ynet.co.il/articles/mobile/0,7340,L-3200553,00.html | CIO https://check-in-out.com/יער-הרקפות-בכוכב-יאיר/ | DZ https://www.d.co.il/41595470/35760/ | B144 https://www.b144.co.il/מסעדות/כוכב-יאיר-צור-יגאל/
- LIST = listing snippets returned by web search for yad2.co.il/realestate/item/3av98d0t and madlan.co.il/listings/0djENzzZlwm, /6jyTN8J8oiS, /1PnIgASPsCv (the sites themselves block automated access)
- C:<file> = https://commons.wikimedia.org/wiki/File:<file> (photo; licences in section 6)

Not reachable (said so, moved on): kyair.org.il 403, madlan.co.il 403, yad2.co.il bot wall, wikiwand 403, hamichlol 403, kyair.localtimeline.com 403, levhamakom.co.il 503, apps.land.gov.il plan PDFs 503 (so no written building rules), jpost "Fading star?" 404, cbs.gov.il profile page not found, Mapillary API needs a token, KartaView API returned nothing, Wikimedia API rate-limited (429) part of the time. onmap, homeless, govmap not tried (script-only sites).

## 1. How the town looks

Facts
- Two halves, merged 2003. Kochav Yair (north-east): core group 1981, phase A finished 1986 with 500-550 families, about 1,130 families today. Tzur Yigal (south and west): cornerstone laid 1991, built in the early 1990s in the "Star towns" programme, about 1,401 families, "more houses than Kochav Yair". About 9,000 residents, 3.07 km2, about 95 m above sea level, ridge up to 150-170 m at the forest. [HW, EW, SH, HOM, YR]
- Almost everything is ground-attached: row cottages, two-family cottages and private houses on 250-500 m2 plots; the wanted ones are on half-dunam plots on the view side (streets Sorek, Harduf, Haruv, Shita). [CAL]
- Kochav Yair is the "villas" half (private houses, historically up to 1M NIS dearer than Tzur Yigal); Tzur Yigal has many two-family and row cottages. [CAL, HOM, NC headline]
- New link neighbourhood (2018-2023) near the entrance, between the halves: 198 units on about 250 m2 plots, mostly two-family or terraced, "build your own home", modern: clean lines, mixed materials, closed street fronts with windows behind aluminium slats, big glazing to the back; described by its own architect as dense. Streets named after archaeological sites. [WAL, TC]
- "Dutch streets" (shared paved streets), underground utilities, natural woodland, many gardens, semi-rural feel. [HOM] One listing sells a house "on a Dutch street". [LIST]
- Listing snippets: 107 m2 house on 310 m2 plot; 160 m2 on 250 m2; 150 m2 corner two-family; two on-plot parking spaces, electric gate with intercom, EV charger, garden with fruit trees, wooden or electric-louvre pergola, storage shed. [LIST; one of the addresses could not be confirmed as being in this town]
- A planned western neighbourhood (1,230 units, up to 6 storeys) is only approved for deposit: not built. [NC]
- OSM counts: 2,158 house footprints inside the town (1,076 Kochav Yair, 1,082 Tzur Yigal by my split), median footprint about 195 m2; 121 named street pieces are `living_street` (36 of them tagged `paving_stones`), 90 `residential`, 53 `tertiary` (asphalt, mostly one-way pairs = boulevards with a median). [OSM]

What the photos show (INFERRED shares; treat as art direction, not statistics)
- Tzur Yigal roofscape 2010 and 2025 [C:CurJi083.jpg, C:מבט על כוכב יאיר צור יגאל מגבעת המוצב בצור יגאל.jpg]: dense rows of near-identical 2-storey cottages with steep gabled terracotta tile roofs (about 95% of roofs), ridge lines parallel in rows, roof windows on many, white or cream plaster walls (about 85%), a few pale yellow or beige; by 2025 dark solar panels on roughly 1 roof in 8 and white roof-top boilers; tall cypress, Norfolk Island pine (Araucaria) and palms poking above the roofs. Far back in the 2025 photo: a band of white flat-roofed cubic 2-storey houses = the new neighbourhood.
- Kochav Yair from the air 2019 [C:PikiWiki Israel 68709 kochav yair.jpg]: larger, lower houses spread on bigger plots under heavy tree cover; hipped terracotta roofs at lower pitch (about 85-90%), a few white flat-roofed rebuilds (about 10%); walls white or cream, some with stone cladding; a boulevard with a planted median, zebra crossings at a T-junction, cars parked parallel along the kerbs; a large dry open field with scattered cypress and pine in the middle of the housing; pine forest ridge and the towers of Tzur Yitzhak behind.
- Public buildings repeat one vocabulary: low hipped terracotta tile roofs over cream concrete or stone walls, wide flattened arches, pergolas on posts. [C:Kokhavj052.jpg, C:Kokhavj043.jpg, C:בית התרבות בצור יגאל.jpg]

Suggested mix for the generator (INFERRED from all of the above)
| Part | House types | Storeys | Roofs | Walls |
|--|--|--|--|--|
| Kochav Yair (from 1986) | 70% detached villa, 30% two-family | 1-2 (40% single storey plus attic) | 85% terracotta hip or gable, 10% flat white, 5% grey or brown tile | 60% white, 25% cream or sand, 15% part stone cladding |
| Tzur Yigal (1990s) | 45% two-family, 35% row of 4-6, 20% detached on view edges | 2 (plus tiled attic with roof windows) | 95% terracotta gable, steep | 85% white or cream, 15% pale yellow or beige |
| New link neighbourhood (2018-23) | 60% two-family, 40% terraced | 2-2.5 | 90% flat with parapet | white plaster with grey, wood-look or stone panels, aluminium slats |
- Roof extras: white solar boiler tank plus collector on about half of the older roofs, PV panels on about 12%, satellite dishes, AC units on walls. [photos; share INFERRED]
- Balconies and pergolas: small upper balcony over the entrance on two-family types; wooden pergola over the back or side terrace is the norm, newer houses use electric louvre pergolas. [LIST, photos]

Front yards, fences, gates (photos give only a few close views; shares INFERRED and partly typical-Sharon knowledge)
- Seen: low retaining wall of rough pale Jerusalem stone, 0.6-1.2 m, with a white picket fence on top and big trees behind [C:Kokhavj033.jpg]; tall clipped hedges, 2 m and more, along collector roads [C:Kokhavj042.jpg]; stone walls and bougainvillea spilling over [C:Kokhavja033.jpg]; the 2005 town sign stands on the same rough-stone low wall [C:Tzur Yigal Sign.jpg].
- Suggested mix: stone wall with hedge above 30%, stone wall with metal or picket railing 25%, tall hedge only 15%, white plaster wall with stone cap 15%, horizontal slat or aluminium panel fence (new neighbourhood, rebuilt houses) 10%, open or very low 5%. Height at the street 1.2-1.8 m; corners and slopes get retaining walls up to 2 m.
- Gates: a pedestrian gate about 1 m wide with an intercom post, and a sliding electric car gate 3-3.5 m wide [LIST: "electric gate, intercom"]; many older houses have an open paved parking pad instead of a car gate.
- Parking: 2 spaces on the plot, side by side, on interlocking pavers, often under a fabric or pergola carport [LIST, INFERRED]; street parking is parallel along the kerb on both sides of 7 m asphalt streets [C:Kokhavj039.jpg]; on the paver "Dutch" streets cars stand in short bays marked by a change of paver colour and half on the shared surface [HOM, INFERRED]; nose-in bay rows only at public buildings, parks and the commercial centres [OSM parking areas].

Streets, sidewalks, lamps
- Boulevards (Sderot HaAretz, Sderot HaDekalim, HaPrahim, Gilad, Nof Harim): asphalt, two one-way carriageways with a planted median (lawn, olives, palms), black-and-white painted kerbs on medians and roundabouts, red-and-white kerbs at corners and bus stops. [C:Kokhavj042.jpg, C:Kokhavja004.jpg, C:CurJi012.jpg]
- Sidewalks: red-terracotta interlocking pavers, sometimes with grey square slabs, grey concrete kerb; red paver aprons around roundabouts. [C:CurJi009.jpg, C:Kokhavj039.jpg, C:Kokhavj054.jpg]
- Lamps: galvanised steel poles about 8-10 m with one cobra-head arm on streets, two arms on boulevards and at roundabouts; park paths have 3-4 m poles with a lantern or globe; the old centre has pink-red "shepherd's crook" lamps; floodlight masts at the amphitheatre. [C:Kokhavj039.jpg, C:Kokhavj062.jpg, C:Kokhavj036.jpg, C:Kokhavj054.jpg, C:Kokhavj051.jpg]
- Dark green tubular guard rails with a wave shape at crossings and roundabouts; round concrete bollards at lawns; brown wooden bins. [C:CurJi022.jpg, C:Kokhavja067.jpg, C:Kokhavja004.jpg]
- Trees: Aleppo and stone pine groves everywhere (the town sits in a KKL forest), cypress, big eucalyptus in the central park, Washingtonia and date palms along the entrance boulevard ("HaDekalim" = the palms), old olives in roundabouts and medians, Araucaria as the typical garden "tower" tree, ficus, Persian lilac and poinciana as street trees, oleander and bougainvillea (magenta, red) as hedges (street-tree species partly INFERRED from small photos). Forest floor is dry pine needles and pale limestone rock; in winter cyclamen, anemone, narcissus. [photos; YR; YN]

Roundabouts (14 in OSM; what stands in them from photos)
- Entrance roundabout: lawn with a raised five-point star bed in red mulch and flowers [C:Kokhavj062.jpg, HW caption]; by 2025 a long pale stone sign wall with bronze-gold 3D letters "כוכב יאיר - צור יגאל", a flower emblem, purple flowers and three palms behind [C:כוכב יאיר-צור יגאל.jpg].
- Old corner sign: low polished stone wall with a red star and "כוכב יאיר / KOKHAV YAIR" under a pine grove [C:Kokhavj063.jpg]. Tzur Yigal: free-standing terracotta-orange 3D letters "צור-יגאל" on a green steel frame on a lawn [C:Tzur Yigal Sign.jpg, 2005].
- Others: a stone draw-well with an iron frame on white pebbles and red mulch, small cone cypresses (next to the big synagogue) [C:Kokhavj032.jpg, C:Kokhavja065.jpg]; an old olive on a lawn with rustic timber beams [C:Kokhavja024.jpg]; a grove of young trees [C:Kokhavja004.jpg]; two olives with a white pebble ring [C:CurJi022.jpg]; a big boulder with grasses and white pebbles in the employment zone [C:CurJi021.jpg].
- OSM centres: 32.21963,34.98406 | 32.21963,34.98674 | 32.22065,34.99388 | 32.22043,34.99624 | 32.22458,34.99752 | 32.22804,35.00488 | 32.22746,35.00663 | 32.22950,35.00431 | 32.21835,34.98650 | 32.21867,34.98556 | 32.21576,34.98609 | 32.21298,34.98736 | 32.21204,34.98968 | 32.21093,34.98043 (Eyal).

## 2. Real places (lat, lon from OSM unless another source is named)

Entrance and the commercial centre "Tzomet Sapir" (offsets in metres from the Paz pumps: x east, y north) [OSM for layout and for the shop list. Confirmed outside OSM: Shufersal Deal (DZ), McDonald's "Kochav Yair junction, commercial centre" (openinghours.co.il and other directories), HaMangal VeHaTabun (B144). Aroma, Super-Pharm, Bank Leumi, Tzomet Sfarim, Warehouse, Miki Miki and Maadanei Gourmet rest on OSM alone]
- Kochav Yair junction on Route 444 with traffic lights: 32.2208,34.9807 (-120,+55). Bus stops "צומת כוכב יאיר" on 444. Entrance road Sderot HaAretz is a dual carriageway running south-east then east.
- A guide tells visitors to "pass the entrance barrier", go straight at the first roundabout and turn right at the second after about 700 m [CIO]: so a barrier post exists on Sderot HaAretz before the HaDekalim roundabout. Exact spot and look (booth, arm, sliding gate) NOT verified; OSM has no barrier node there and the 2010 photos do not show it.
- North side of the entrance road, one compound of about 9,100 m2:
  - Paz fuel station 32.22031,34.98198 (0,0) with its "yellow" shop building (about 23 x 14 m, 310 m2) at (+15,+12).
  - Strip A (about 49 x 12 m, long axis north-south, 589 m2) at (+53..+82, -36..+14); from south to north: Aroma 32.22007,34.98261, Bank Leumi 32.22017,34.98266, Super-Pharm 32.22028,34.98271, Warehouse (clothes) 32.22038,34.98277.
  - Round kiosk building (about 12 m across, 103 m2) at (+58,+17): "Miki Miki" wine shop 32.22046,34.98260.
  - Strip B (about 42 x 14 m, long axis north-west to south-east, 575 m2) at (+12..+54, +22..+59): McDonald's 32.22057,34.98243, Tzomet Sfarim 32.22064,34.98235, Maadanei Gourmet (butcher) 32.22073,34.98223. McDonald's is an in-line unit of this strip in OSM, not a stand-alone drive-through building (INFERRED; directories only say "Kochav Yair junction, commercial centre").
  - Parking: three small lots north and east of strip B, a one-way service loop through the forecourt; a footpath leads east along the road to the first roundabout.
  - Mountain-bike trails behind the centre are called "Single Aroma" and "Ma'ale Aroma 2" and climb to Mitzpe Sapir.
- South side: the employment zone (streets Tzur, Bazelet, Halamish, Granit, Yahalom). Shufersal Deal "Tzomet Sapir commercial centre", address Bazelet 15 (other listings: Tzur 10) [DZ]: one big box about 118 x 50 m at 32.21927,34.98182 with about 12,700 m2 of marked car park in nine aisles on its west side. Around it 2-3 storey white and stone-clad office and light-industry blocks; one has stone arches and a blue glass drum [C:CurJi021.jpg, C:CurJi015.jpg]. Fire station 32.21859,34.98508. Bus terminal 32.21856,34.98024.
- On Route 444 north of the junction: "One" fuel station with a canopy 32.22288,34.98081 and the grill restaurant "HaMangal VeHaTabun" 32.22353,34.98098 [OSM, B144]. Delek station at Tira junction 32.23185,34.98155. Three reservoir ponds west of 444.

Kochav Yair centre (Derech HaMerkaz / Gilad / Sderot HaAretz)
- Council building 32.22451,34.99893; post office 32.22432,34.99925; Super Bonus 32.22444,34.99807; a bank 32.22451,34.99830; car park 3,280 m2 at 32.22467,34.99863. Pizza "Leonardo" at Derech HaMerkaz 4 [B144].
- Old commercial centre (2010 photos): single-storey arcade of wide flattened arches in cream concrete under a low terracotta hip roof, around a lawn plaza with a grass-and-stone amphitheatre (curved seating tiers, three flag poles, floodlight masts), a small metal sculpture, pink crook lamps, flower beds. [C:Kokhavj051.jpg, C:Kokhavj052.jpg, C:Kokhavj053.jpg, C:Kokhavja053.jpg, C:Kokhavja055.jpg, C:Kokhavj045.jpg]
- "Lev HaMakom" community centre and country club, HaMerkaz 3 (32.22233,34.99880): about 5 dunams, founded 1987, indoor pool, outdoor summer pool, toddler pool, the "wave pool" (half-Olympic, covered and heated in winter), sauna, gym, tennis courts [levhamakom.co.il and a court filing at law.acri.org.il, both read only as search snippets]. Pools at 32.22241,34.99800 and 32.22204,34.99830; pitches around 32.2217,34.9985. "Mercaz Pais Kehilati" hall: two storeys, salmon and cream striped masonry, grid windows [C:Kokhavj054.jpg].
- Schools: Keshet (state) 32.22339,34.99895; Dekel (state-religious) 32.22358,34.99951; Ilan Ramon middle school 32.22286,34.99992; Nof Tzurim (Tzur Yigal) 32.21266,34.98605 [HW, OSM]. School look: two storeys, beige stone-look bands, grid windows, steel fence [C:Kokhavj050.jpg]. Library 32.22267,35.00076.
- Youth: Scouts "Tzur" 32.22131,34.99765 and Bnei Akiva 32.22093,34.99794 in white single-storey huts with terracotta hip roofs and painted murals [C:Kokhavj056.jpg]; Scouts "Afik" in Tzur Yigal; "Krembo Wings" at the middle school [HW].
- Synagogues: Kochav Yair has three (Central, Beit El, Ahavat Yisrael); Tzur Yigal has three side by side (Ashkenazi, Yemenite, Sephardi) at 32.21373-32.21388,34.98873-34.98923; two Chabad houses [HW]. The big one by the well roundabout: sweeping terracotta roof on concrete walls, pergola forecourt, a menorah on the roof [C:Kokhavj043.jpg, C:Kokhavj032.jpg]. Ways at 32.22267,34.99314 and 32.22739,35.00482.
- Cemetery on a wooded hill in the middle of Kochav Yair 32.22095,34.99614 [HW, C:Kokhavj058.jpg]. Sculpture of four seated white figures on a bench under date palms [C:Kokhavj048.jpg].

Parks, viewpoints, nature
- Ya'ar HaRakafot (Cyclamen Forest) 32.2225,34.9971 [YR], about 200 dunams of pine: Canary pine in the east, Aleppo pine in the west; 600 m loop trail with a wooden deck path, rope rails, an entrance through a wooden door, a hand-painted wooden sign and a cloth "forest guard" doll; Byzantine winepress, cistern, terraces; no bikes, fires or picnics, dogs on a leash. Entrance sign photo GPS 32.22151,35.00004. [YR, CIO, C:שלט הכניסה ליער הרקפות.jpg, C:יער הרקפות.png]
- Mitzpe HaAchim (Brothers' lookout) 32.21991,35.00018: built 2012 by local youth, memorial lookout over Tzur Yitzhak, Alfei Menashe and Qalqilya, reached by steps from the forest trail. [HW, CIO, OSM]
- Mitzpe Sapir forest and picnic site 32.22169,34.98416 behind the entrance centre: stone pines, cypress, boulders as car barriers, picnic tables, a red slide and swings, burial caves, 1.5 h green loop trail. [YN, C:SapirOut007.jpg, C:SapirOut002.jpg]
- Central park strip in Kochav Yair: eucalyptus and pine, asphalt path with red kerb, round-log pergolas with benches, outdoor fitness bars, people with dogs. [C:Kokhavj034.jpg, C:Kokhavj036.jpg, C:Kokhavj040.jpg]
- Archaeological garden 32.22114,34.99460 (olive press, concrete cross-shaped trough, sign frames). [C:91177 kochav yair the archaeological garden PikiWiki Israel.jpg, C:Kokhavja021.jpg]
- Park Shamir, Tzur Yigal 32.2144,34.9867 [SH]: opened 2021, 13 dunams, "food forest" with 261 fruit and local trees, no lawns and no play equipment, gravel side trails, shaded seats, cold-water fountain, a dog park (32.21475,34.98770) and a concrete pumptrack with an orange rules sign (32.21479,34.98672); skate area 32.21481,34.98591; café 32.21508,34.98532; sports hall 32.21363,34.98474. [SH, OSM, C:הנחיות רכיבה על מסלול האופנים האתגרי.jpg]
- Second dog park: 32.22402,35.00015 (Kochav Yair, by the school campus). [OSM]
- Giv'at HaMutzav (Stronghold Hill) 32.21194,34.98531, south-west edge of Tzur Yigal: rocky hill, dirt plateau with a tall flag pole, red benches, a memorial circle of rough limestone slabs and standing stones under olive trees, a heritage sign board, old concrete bunker pieces, the "Land of Israel plants hill" garden with a cut-out welcome figure, a red-white swing barrier on the track. [HW, C:Tsur-Yigal-053.jpg, C:Tsur-Yigal-059.jpg, C:Tsur-Yigal-051.jpg, C:146984 tzur yigal israel botanical garden PikiWiki Israel.jpg]
- Tzur Yigal culture house: one storey, stone cladding, terracotta hip roofs, column porch [C:בית התרבות בצור יגאל.jpg]. "Eliko" playground with a blue ball-shaped climber and red and yellow tube slides [C:גן השעשועים אליקו צור יגאל.jpg]. A rope swing on a tree in a lawn garden [C:נדנדה.jpg].
- Also listed: Tabor oak reserve and Nahal Alexander on the north edge, Horvat Hanut north of the entrance road, Mitzpe HaBanim memorial, ruins Horvat Ra'ash 32.22896,35.00730 and Horvat Mazra'a 32.23265,34.99495. [HW]
- Surroundings: Tira 2 km north-west, Kibbutz Eyal on the south-west edge (wineries, classic-car collection), Qalqilya about 1 km south behind the barrier fence, Tzur Yitzhak towers 1 km north; Highway 6 with the Eyal interchange to the west. [EW, YN, CAL] The Eyal crossing itself: no usable source found; leave it out of the playable area.
- Local life found: monthly local paper "Kochav Yair", a Rosh HaShana fair, Independence Day show, olive-season events (calameo issues via search); cafés are few, "oriental grills sit at the fuel stations" [YN]. No source for a weekly market.

## 3. Street names

- The council gives each group of streets one theme [WAL]. Groups read from the street list [OSM; grouping INFERRED]:
  - Kochav Yair: regions of the country (HaGilad, Golan, Gilboa, HaNegev, HaSharon, HaShomron, HaShfela, HaArava, HaEmek, HaMidbar, HaHar, HaYam), northern and border places beginning with ב and ד (Biranit, Bar'am, Be'eri, Barak, Barkai, Bat Shlomo, Beit El; Dan, Dalton, Daliyot, Dishon, Dor, Dotan, Dvora, Dikla, Dafna), and flowers off Derech HaPrahim (Kalanit, Nurit, Narkis, Karkom, Lotem, Hadas, Vered, Yasmin), mostly as short dead-end "Mavo" lanes.
  - Tzur Yigal: trees off HaIlanot (Egoz, Oren, Ela, Alon, Erez, Eshel, Brosh, Haruv, Shita, Shaked), birds (Agmit, Ankor, Dror, Zamir, Snunit, Agur, Efroni, Shahaf), mountains off HaPsagot and HaRechasim (Arbel, Carmel, Tavor, Nevo, Atzmon, Snir), gems (Odem, Bareket, Topaz, Yahalom, Leshem, Sapir, Shoham, Margalit, Avnei HaHoshen), rocks in the employment zone (Bazelet, Granit, Halamish, Tzur), wild plants (Harduf, Yasmin, Ya'ara, Moran, Rotem, Kornit), and biblical valleys, streams and sites (Emek HaEla, Emek Dotan, Giv'on, Gilgal, Sorek, Kidron, Besor, Zavitan, Netafim, Nahshon, Avdat, Tzor'a).
  - Main boulevards: Sderot HaAretz (entrance spine to Kochav Yair), Sderot HaDekalim and Nof Harim (Tzur Yigal spine).
- Tzor'a (צרעה), Tzur Yigal, centre 32.21426,34.99043, CBS street code 1224:3127 [OSM]: a 227 m L-shaped shared "Dutch" street paved with paving stones, from Nof Harim (32.21367,34.98949) up to a bend (32.21475,34.99063) and on to Harduf (32.21437,34.99116); footpaths lead off both ends. Ten mapped footprints along it of 119-226 m2 (most 119-128 m2: small two-family or row cottages; INFERRED). Neighbours: Harduf, Margalit, Agmit, Dafna, Nevo, Emek HaEla. Within 100-170 m: a viewpoint to the north-west, the three synagogues to the west and south-west, two pocket parks to the south-east; dog park and Park Shamir 260 m west; bus stop "Nof Harim/Margalit" 150 m. Harduf next door is one of the sought-after view streets [CAL]. Expect: paver surface without raised sidewalks, parking bays in a second paver colour, stone garden walls with hedges, white cottages with steep terracotta roofs.

## 4. Brand sign colour schemes (plain facts; hex values are approximations from the brands' public signage, NOT taken from official guides)

| Brand | Colours (approx.) | Layout in words |
|--|--|--|
| Paz | yellow #FFD200, blue #0046AD, red #E4002B, white | yellow canopy fascia with a blue band; name in blue; a small three-colour triangular mark |
| yellow (Paz shop) | yellow #FFD500, black #111111 | lowercase Latin "yellow" in black on a solid yellow fascia |
| McDonald's Israel | red #DA291C, yellow #FFC72C, white | white name on red with yellow accent; newer branches use dark grey or wood panels with a yellow accent; kosher branches use a blue sign field instead of red (which type this branch is: not verified) |
| Aroma | black #000000, red #E2231A, white | white lowercase "aroma" on black with a red accent, small "espresso bar" below; red cups and awnings |
| Super-Pharm | white, blue #003DA5, red #E4002B | blue name on a white fascia with a red underline accent; Hebrew and Latin side by side |
| Shufersal (Deal) | red #E30613, white, yellow #FFD100 accent | white name on red; "Deal" tag in yellow or white |
| Bank Leumi | white, blue #0057B8, light blue #00A3E0 | blue name on white, small angular blue mark; blue ATM surround |
| Tzomet Sfarim | red #D7182A, white | white name on a red block |
| Delek | red #D6001C, white, dark blue #1D2A6B accent | white name on red canopy fascia |
| One (fuel, on 444) | not researched | plain "One" text |
| Israel Post | red #E1251B, white | white name and a white running-deer emblem on red; red post boxes |
| Meuhedet | orange #F58220, blue #1B3E93, white | name on white with orange and blue accents (least certain row) |
Project rule stays: write the names as plain text in these colours, draw no logo artwork.

## 5. Ten mission ideas (fictional characters only)

1. Cyclamen caper: someone is digging up protected bulbs in the Cyclamen Forest at night. Follow the wheelbarrow tracks along the deck trail and catch the bulb smuggler before the wooden door closes.
2. Hot order: carry six meals from the entrance centre to the hungry scouts at the "Tzur" hut before they go cold; every roundabout you cut across costs reputation.
3. The missing star: the star bed of the entrance roundabout has been "borrowed" for a garden party. Find it, load it on a pickup and put it back before the morning school run.
4. Wave-pool mystery: the country club's wave machine remote vanishes on the hottest day of the year. Follow wet footprints from the pool to the tennis courts.
5. Bin night on Tzor'a: a prankster swapped every wheelie bin on the street. Put the right colours back at the right gates before the rubbish truck turns in from Nof Harim.
6. Poodle on the run: a pampered dog slipped out of the dog park. Track it through Park Shamir and the pumptrack, bribing it with snacks from the centre.
7. Single Aroma: ride the bike trail down from Mitzpe Sapir with a tray of coffees for the fire station crew without spilling.
8. Friday rush: before the siren, collect challah, wine, flowers and a book from four shops and deliver them to grandma in Tzur Yigal; the car park is the boss fight.
9. The fake inspector: a con man in a yellow vest hands out home-made parking tickets at the big supermarket car park. Chase his scooter through the employment zone.
10. Amphitheatre night: the loudspeakers for the town show are gone an hour before it starts. Three suspects, three garden sheds, one very loud clue.

## 6. Freely licensed photos (Wikimedia Commons)

Licence checked through the Commons API licence field of each file page (machine-readable copy of the page's licence template). One file page was also read directly (Kokhavj063.jpg). File page = https://commons.wikimedia.org/wiki/File:<name>.

| File | Licence | Author, date | Shows |
|--|--|--|--|
| כוכב יאיר-צור יגאל.jpg | CC BY-SA 4.0 | Meirchot, 2025-05-24 | entrance roundabout with the stone town-name wall and palms |
| מבט על כוכב יאיר צור יגאל מגבעת המוצב בצור יגאל.jpg | CC0 | ארז ברד ענבים, 2025-01-31 | Tzur Yigal roofscape, culture-hall roof in front |
| PikiWiki Israel 68709 kochav yair.jpg | CC BY 2.5 | דוד בר, 2019 | aerial view of Kochav Yair houses, boulevard, forest |
| KokhavYair.JPG | CC BY-SA 3.0 | user:idobi, 2009-01 | whole town from the south-east, red roofs |
| Kokhav Ya'ir.jpg | CC BY-SA 3.0 | Beny Shlevich, 2006-08-19 | town from Tzur Natan (hazy panorama) |
| Tzur Yigal Sign.jpg | CC BY-SA 3.0 | Beny Shlevich, 2005-09-09 (author not machine-readable) | orange 3D name letters on a lawn |
| בית התרבות בצור יגאל.jpg | CC BY-SA 4.0 | Ærøzz, 2021-06-29 | Tzur Yigal culture house |
| גן השעשועים אליקו צור יגאל.jpg | CC0 | ארז ברד ענבים, 2025-09-24 | "Eliko" playground climber (dark photo) |
| הנחיות רכיבה על מסלול האופנים האתגרי.jpg | CC BY 4.0 | Meirchot, 2025-03-16 | pumptrack rules sign, track behind |
| נדנדה.jpg | CC BY 4.0 | Meirchot, 2026-04-13 | rope swing in a garden park |
| שלט הכניסה ליער הרקפות.jpg; יער הרקפות.png | CC BY 4.0 | Meirchot, 2025 | forest entrance sign and deck; the "guard" doll |
| Tsur-Yigal-051/053/057/059/061/062/065.jpg; Tsur-Yigal-Givat-ha-Mutsav-069...191.jpg | CC BY 4.0 | Bukvoed, 2021-10-31 | Giv'at HaMutzav: gate, flag plateau, memorial stones, views (only 11 of the series checked) |
| 146984...146996 tzur yigal israel botanical garden PikiWiki Israel.jpg | CC BY 2.5 | israel zeller, 2024-10-10 | plants garden, memorial bench (2 of 13 checked) |
| 91177...91182 kochav yair the archaeological garden PikiWiki Israel.jpg | CC BY 2.5 | israel zeller, 2022-10-13 | archaeological garden signs (1 of 6 checked) |
| 91773...91785 kibbutz eyal givat hamutzav PikiWiki Israel.jpg | CC BY 2.5 | israel zeller, 2022-10-15 | heritage sign boards on the hill (1 of 13 checked) |
| Kokhavj029-063.jpg, Kokhavja004-080.jpg, CurJi009-022 and 083.jpg, SapirOut002/007.jpg | "Attribution" only (Commons {{Attribution}} template, category "Attribution only license"): use allowed if the author is credited; no CC version stated | Ori~, 2010-07-24, 2010-12-16, 2010-12-24 | the best street-level set: roundabouts, old centre, amphitheatre, synagogue, park, streets, cemetery, entrance sign, Tzur Yigal roofs, Mitzpe Sapir |
- Credit line pattern: "<file>" by <author>, <licence>, via Wikimedia Commons. BY-SA files: adapted versions must carry the same licence.
- Not for the game: PikiWiki Israel 6155 border.jpg (public domain, warning sign on the barrier fence: political), ORKOCHAV.jpg (a book cover), "People of..." category, Or Ravid 2024.jpg (a person).
- Licence NOT verified: the files in each series that I did not check one by one (see "checked" notes), the rest of the Ya'ar HaRakafot category (IHM map images, 3 PNGs), SapirOut004-016, Kokhavja026 and 030, NNKokhavj025 and 027, the cemetery military-plot subcategory, CurJi084-086.
- No freely licensed photo was found of the Paz centre, McDonald's, Aroma, the entrance barrier, the country club pools or any typical house front with its gate: these stay INFERRED until someone photographs them.
