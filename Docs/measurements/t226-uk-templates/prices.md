# T-226: UK template prices and their sources

The UK version of every US template (T-226, Part D), in `apps/web/src/lib/vertical-packs/*-uk.ts`. Every price
line in those files carries `// src: KEY`; the keys are in each group's source table below. Researched 2 December
2026 from UK cost guides; typical consumer prices outside London (London and the South East run about 20 to 30%
higher). Some guides (Checkatrade, MyBuilder, Bark) refuse automated reading: a figure taken only from a search
summary of such a page says so, and is backed by a fetched source where one exists.

**The owner reviews these numbers before they ship.** The UK templates are behind one switch,
`NEXT_PUBLIC_UK_TEMPLATES=on` in Vercel (read at build time: redeploy after setting it). Until then no business sees
them. "Painting & Decorating (UK)" is the existing UK template and is not repeated here (its prices were not
re-researched). Percentages and multipliers marked "(not money)", "(%)" or "(×)" were carried from the US templates
unless a source is given.

## Heating, hot water, electrical and plumbing

Files (all in `apps/web/src/lib/vertical-packs/`): `water-heater-uk.ts`, `hvac-uk.ts`, `electrical-uk.ts`, `plumbing-uk.ts`.
Research date: 2 December 2026. All prices are VAT-inclusive consumer prices in GBP, rounded to trade numbers.
Most sources are dated 2026, so there is no inflation adjustment unless a row says so. Heat pumps and air-to-air heat pumps are
0% VAT until March 2027; the source prices already reflect that.
Several of the big guides (Checkatrade, MyBuilder) refuse automated fetching (HTTP 403). Where a figure comes only from a search
result's summary of such a page, the row says so.

### Sources (keys used in the `// src:` comments)

| key | source (URL, date) | what it says |
|---|---|---|
| WH-1 | Screwfix RM Cylinders Prostel indirect unvented: https://www.screwfix.com/p/rm-cylinders-prostel-indirect-unvented-cylinder-150ltr/50875 , .../210ltr/30112 , .../indirect-horizontal-unvented-hot-water-cylinder-250ltr/5375f (search result, Dec 2026) | 150 L £608.98, 210 L £769.98, 250 L (horizontal) £971.99 inc VAT. 120 L direct £572.99 |
| WH-2 | Megaflo Eco list prices: Travis Perkins 210i https://www.travisperkins.co.uk/heatrae-95050469-megaflo-eco-unvented-cylinder-indirect-210l/p/875530 ; City Plumbing 250i https://cityplumbing.co.uk/Heatrae-Sadia-Megaflo-Eco-Unvented-Indirect-Cylinder-250L-95050472/p/875531 ; tanks-direct 145 L (search results, Dec 2026) | 210i £1,489.60 retail; 250i £1,679.46 inc VAT; 145 L indirect £1,624.80 inc VAT |
| WH-3 | Boilerguide, https://www.boilerguide.co.uk/articles/unvented-cylinder-installation (updated 29 Jul 2025); Checkatrade unvented guide (updated Nov 2024, via search summary) | cylinder alone £300–£1,500 (Boilerguide), £400–£2,000 (Checkatrade); total £900–£3,500 |
| WH-4 | BookABuilder UK, https://www.bookabuilderuk.com/blog/uk-water-tank-replacement-cost-2026 (13 Jun 2026) | G3 installation labour £600–£1,500; removal of old tank and system adjustments £200–£600; system upgrades (pressure reducing valve, expansion vessel, discharge pipework) £300–£800; total £1,800–£3,500 |
| WH-5 | Plumbnation, Kingspan Albion Aerocyl heat pump 210 L, https://www.plumbnation.co.uk/site/kingspan-albion-aerocyl-heat-pump-210l-unvented-cylinder/ (search result, Dec 2026) | £1,321.64 inc VAT, against £769.98 for a standard 210 L indirect (WH-1): about £550 more |
| WH-6 | Heatable, https://heatable.co.uk/new-boilers/advice/boiler-expansion-vessel-replacement-cost (2026, via search summary) | expansion vessel replacement £180–£450; part only £40–£160 |
| WH-7 | Screwfix drip trays (e.g. https://www.screwfix.com/p/essentials-28ltr-drip-tray-490mm-x-645mm-x-120mm/220hj ) £29.69–£59.99 inc VAT; BestBuilders plumber rate £45–£70/h (PL-4) | tray plus about 30 minutes and a drain fitting |
| HV-1 | BestBuilders, https://www.bestbuilders.co.uk/costs/split-air-conditioning-cost-uk (12 Nov 2026) | installed single split: 2.0 kW £1,080–£1,580; 2.5 kW £1,250–£2,170; 3.5 kW £1,420–£2,500; 5.0 kW £1,670–£3,000; 7.0 kW £2,000–£3,500. Each extra indoor unit £580–£1,250; extra pipe run (over ~5 m) £125–£330; siting/access (roof, height) £83–£500; making good incl. trunking £0–£300; electrical (dedicated spur/way/isolator) £150–£500 |
| HV-2 | MyJobQuote, https://www.myjobquote.co.uk/costs/air-source-heating-pump.md (9 Sep 2026) | heat pump supply only: 2-bed £3,500, 3-bed £3,900, 4-bed £4,200, 5-bed £4,500; electricians £250–£500/day, plumbers £45–£80/h |
| HV-3 | derived from HV-2's trade rates | like-for-like swap: two engineers for about two days ≈ £1,800 labour incl. commissioning; removal of the old unit about half a day ≈ £300 |
| HV-4 | MyJobQuote, https://www.myjobquote.co.uk/costs/new-central-heating-cost.md (20 Oct 2026); Heatable https://heatable.co.uk/new-boilers/advice/boiler-installation-costs-prices (2026, via search summary) | gas combi supply only: 24–27 kW £525–£1,500; 28–34 kW £575–£2,150; 35–42 kW £800–£2,950; labour combi to combi same place £550–£800; average install about £2,750. Heatable: like-for-like combi £2,000–£3,500 |
| HV-5 | First Call Home Services, https://firstcallhomeservices.co.uk/blog/boiler-installation-cost (Apr 2026) | removal of old boiler £150–£300 incl. disposal; magnetic filter £50–£150; all-in combi same place £2,800–£3,500 |
| HV-6 | MyJobQuote central heating (as HV-4) | smart thermostat installation about £265 |
| HV-7 | MyJobQuote, https://www.myjobquote.co.uk/costs/installing-air-conditioning.md (2 Nov 2026) | single split £550–£2,100 (avg ~£1,200); replacing a unit incl. disposal of the old £625–£2,300; £600–£1,200 per extra room; 3 rooms £1,750–£4,500 |
| HV-8 | Airtasker UK aircon cost https://www.airtasker.com/uk/costs/aircon-installation/aircon-installer-cost (2026, via search summary); Zest guide (2025) | condensate pump adds £100–£250 (Airtasker), £100–£200 (Zest 2025) |
| HV-9 | Ocean Air UK, Daikin BRP069 Wi-Fi adaptor https://www.oceanairuk.com/products/daikin-brp069b45-wi-fi-adaptor-for-onecta-app-5-0kw-7-1kw (search result, Dec 2026) | £74.46–£77.52 inc VAT |
| EL-1 | MyJobQuote, https://www.myjobquote.co.uk/costs/replace-a-fuse-box.md (2 Nov 2026) | 10-way £480–£640, 12-way £610–£850 supply and fit; meter tails upgrade £100–£200; electrician £45–£75/h |
| EL-2 | BookABuilder UK, https://www.bookabuilderuk.com/blog/consumer-unit-fuse-box-cost-2026 (2026, via search summary) | surge protection device £50–£120 (part) |
| EL-3 | MyJobQuote, https://www.myjobquote.co.uk/costs/install-ev-charging-station.md (6 Oct 2026) | labour only about £600; untethered 7 kW charger £350–£700, tethered £450–£800; average installed £1,000 |
| EL-4 | MyBuilder EV guide https://www.mybuilder.com/electrical/price-guides/electric-car-charger-installation-cost (2026, via search summary; page refuses fetching) | standard quote assumes ~10 m of cable; £10–£20 per extra metre |
| EL-5 | Rapid Online, Easee 100 A single-phase Equalizer https://www.rapidonline.com/easee-90500uk-100a-single-phase-equalizer-kit-65-4512 (search result, Dec 2026) | £99.00 ex VAT (= £118.80 inc VAT) |
| EL-6 | E.ON Next, https://www.eonnext.com/electric-vehicles/guides/ev-charger-in-older-homes-electricial-upgrades-explained (correct at 1 Dec 2026) | a faster charger "triggers a £1,000 upgrade to your supply" |
| PL-1 | Fantastic Services, https://www.fantasticservices.com/cost-guides/plumbing/toilet-installation/ (2026) | like-for-like labour £100–£200 (outside London); close-coupled toilet £100–£250 |
| PL-2 | Fantastic Services, https://www.fantasticservices.com/cost-guides/plumbing/tap-installation/ (2026) | like-for-like tap swap labour £60–£130; mixer tap £40–£100; minimum call-out £60–£120 for the first hour |
| PL-3 | MyBuilder waste disposal guide https://www.mybuilder.com/plumbing/price-guides/garbage-disposal-installation (via search summary; page refuses fetching); HaMuch https://hamuch.com/cost/insinkerator-waste-disposal (updated Feb 2026) | unit £70–£150, labour £50–£100, removal of old unit £20–£50 (MyBuilder); fitted £130–£550, InSinkErator units £100–£550 (HaMuch) |
| PL-4 | BestBuilders, https://www.bestbuilders.co.uk/guides/costs/how-much-do-plumbers-charge-per-hour-2026 (2026, via search summary) | call-out or minimum charge £60–£110 outside London; £45–£70 per hour |
| PL-5 | HaMuch kitchen mixer tap https://www.hamuch.com/cost/kitchen-mixer-tap (2026, via search summary) | £60 line item for fitting isolation valves on a mixer tap (two valves) |

### water-heater-uk.ts (`water-heater-uk`, "Hot water cylinders (UK)")

| template | price line | £ value | source key | source | note |
|---|---|---|---|---|---|
| Hot Water Cylinder Replacement | wh_removal | 250 | WH-4 | BookABuilder removal £200–£600 | lower end: like-for-like, no system changes |
| ″ | tank_120 | 750 | WH-1, WH-2, WH-3 | Prostel 120 L ~£575–£600; Megaflo dearer | between budget (Prostel) and premium (Megaflo), nearer budget; mid-range brands such as Telford/Joule |
| ″ | tank_150 | 850 | WH-1, WH-2 | Prostel 150 L £608.98; Megaflo ~£1,625 | as above |
| ″ | tank_180 | 925 | WH-1, WH-2 | interpolated between 150 and 210 | |
| ″ | tank_210 | 1000 | WH-1, WH-2 | Prostel £769.98; Megaflo £1,489.60 | about the midpoint |
| ″ | tank_250 | 1150 | WH-1, WH-2 | Prostel £971.99; Megaflo £1,679.46 | |
| ″ | tank_300 | 1350 | WH-1 | +about £200 per size step as Prostel 210→250 | derived |
| ″ | connect_indirect | 700 | WH-4 | G3 labour £600–£1,500 | lower-middle: like-for-like, includes the safety kit |
| ″ | connect_direct | 600 | WH-4 | as above | no coil or zone valve to connect: the low end |
| ″ | connect_heat_pump | 1200 | WH-4 + WH-5 | £700 labour + about £500 more for a heat pump cylinder | the size step prices a standard cylinder, so the heat pump premium sits here |
| ″ | add-on Expansion vessel | 150 | WH-6 | part £40–£160; standalone job £180–£450 | an add-on while the engineer is already there: part + a little time |
| ″ | add-on Drip tray | 90 | WH-7 | tray £29.69–£59.99 + 30 min at £45–£70/h | derived |
| ″ | add-on New discharge pipe | 200 | WH-4 | bundle of three items £300–£800 | derived: about a third of the top, the pipe run is the biggest of the three |
| ″ | siteVisit.estimateAbove | 4000 | WH-4 | typical job ~£1,800–£2,000 | derived: about 2x the typical job |
| ″ | multiplier Loft ×1.2 | (not money) | — | kept from the US pack (Attic ×1.2) | owner to judge |

Typical result: 150 L indirect = 250 + 850 + 700 = £1,800 (WH-4 total £1,800–£3,500; Tradecost UK £900–£2,200).

### hvac-uk.ts (`hvac-replacement-uk`, "Heating and air conditioning (UK)")

| template | price line | £ value | source key | source | note |
|---|---|---|---|---|---|
| Air Conditioning Replacement | ac_removal | 150 | HV-7 | replacing incl. disposal £625–£2,300 vs new £550–£2,100 | the difference, ~£75–£200 |
| ″ | ac_2_5kw | 1700 | HV-1 | 2.5 kW £1,250–£2,170 | midpoint |
| ″ | ac_3_5kw | 1950 | HV-1 | 3.5 kW £1,420–£2,500 | midpoint |
| ″ | ac_5kw | 2350 | HV-1 | 5.0 kW £1,670–£3,000 | midpoint |
| ″ | ac_7kw | 2750 | HV-1 | 7.0 kW £2,000–£3,500 | midpoint |
| ″ | add-on New pipework | 250 | HV-1 | extra pipe run £125–£330 | |
| ″ | add-on Wi-Fi control | 110 | HV-9 | adaptor £74.46–£77.52 + ~30 min | derived |
| ″ | siteVisit.estimateAbove | 5000 | HV-1 | typical £2,000–£2,500 | derived: about 2x |
| Air Source Heat Pump Replacement | hp_removal | 300 | HV-3 (HV-2 rates) | half a day, two engineers | derived |
| ″ | hp_5kw (up to 5 kW) | 5300 | HV-2 + HV-3 | 2-bed £3,500 + £1,800 labour | |
| ″ | hp_7kw (6 to 7 kW) | 5500 | HV-2 + HV-3 | interpolated £3,700 + £1,800 | |
| ″ | hp_9kw (8 to 9 kW) | 5700 | HV-2 + HV-3 | 3-bed £3,900 + £1,800 | BUS average 2025 size was 8.4 kW |
| ″ | hp_11kw (10 to 11 kW) | 5900 | HV-2 + HV-3 | interpolated £4,050 + £1,800, rounded | |
| ″ | hp_12kw | 6000 | HV-2 + HV-3 | 4-bed £4,200 + £1,800 | |
| ″ | hp_14kw | 6200 | HV-2 + HV-3 | interpolated £4,350 + £1,800, rounded | |
| ″ | hp_16kw | 6300 | HV-2 + HV-3 | 5-bed £4,500 + £1,800 | |
| ″ | add-on Smart thermostat | 265 | HV-6 | about £265 | |
| ″ | siteVisit.estimateAbove | 12000 | HV-2 | typical ~£6,000 | derived: about 2x |
| Combi Boiler Replacement | boiler_removal | 200 | HV-5 | £150–£300 | |
| ″ | boiler_24_26kw | 2000 | HV-4, HV-5 | supply ~£1,000 (24–27 band) + labour £675 + ~£300 flue, filter, controls | with removal: £2,200, inside Heatable's £2,000–£3,500 |
| ″ | boiler_27_30kw | 2250 | HV-4, HV-5 | supply ~£1,250 + £675 + £300 | |
| ″ | boiler_31_35kw | 2500 | HV-4, HV-5 | supply ~£1,500 + £675 + £300 | |
| ″ | boiler_36_40kw | 2850 | HV-4, HV-5 | supply ~£1,875 (35–42 band midpoint) + £675 + £300 | |
| ″ | boiler_over_40kw | 3100 | HV-4, HV-5 | supply ~£2,100 + £675 + £300, rounded | |
| ″ | add-on Smart thermostat | 265 | HV-6 | | |
| ″ | siteVisit.estimateAbove | 5000 | HV-4 | typical ~£2,500 | derived: about 2x |
| Air Conditioning Installation | ms_first_room | 1800 | HV-1, HV-7 | 2.5–3.5 kW midpoints £1,700–£1,950; MJQ avg £1,200 | |
| ″ | ms_more_rooms (per room) | 900 | HV-1, HV-7 | £580–£1,250 / £600–£1,200 | midpoint |
| ″ | ms_large_room (per room) | 400 | HV-1 | 5.0 kW midpoint − 3.5 kW midpoint ≈ £375 | |
| ″ | ms_upstairs_room (per room) | 200 | HV-1 | extra pipe run £125–£330 | |
| ″ | ms_removal | 150 | HV-7 | as ac_removal | |
| ″ | ms_wall_bracket | 120 | HV-1 | siting/access £83–£500 | lower end; bracket at ground floor height |
| ″ | ms_roof | 450 | HV-1 | siting/access £83–£500 | upper end; flat roof only (pitched roofs are not permitted development, HV-7) |
| ″ | ms_long_run | 250 | HV-1 | extra pipe run £125–£330 | |
| ″ | add-on Pipe trunking | 150 | HV-1 | making good incl. trunking £0–£300 | midpoint |
| ″ | add-on Condensate pump | 180 | HV-8 | £100–£250 | |
| ″ | add-on New dedicated circuit | 300 | HV-1 | electrical £150–£500 | |
| ″ | siteVisit.estimateAbove | 8000 | HV-7 | 3 rooms £1,750–£4,500 | derived: about 2x a three-room job |
| shared | multipliers Loft ×1.15, Basement or cellar ×1.1 | (not money) | — | US had Attic ×1.12, Crawl space ×1.15 | owner to judge |

### electrical-uk.ts (`electrical-uk`, "Electrical (UK)")

| template | price line | £ value | source key | source | note |
|---|---|---|---|---|---|
| Consumer Unit Replacement | consumer_unit | 550 | EL-1 | 10-way £480–£640 | midpoint, rounded; Checkatrade's 10-way RCBO figure is ~£485 |
| ″ | meter_tails_60a | 150 | EL-1 | tails £100–£200 | midpoint |
| ″ | consumer_unit_extra_ways (per circuit over 10) | 85 | EL-1 | 12-way midpoint £730 − 10-way midpoint £560 = £170 for 2 ways | new line, see "ids renamed" |
| ″ | add-on Surge protection device | 120 | EL-2 | part £50–£120 | top of the range, covering the fitting while the board is open |
| ″ | siteVisit.estimateAbove | 1500 | EL-1 | typical ~£550–£700 | derived: about 2x |
| EV Charger Installation | ev_install | 600 | EL-3 | labour only ~£600 | |
| ″ | ev_extra_run (per metre) | 15 | EL-4 | £10–£20 per metre | midpoint |
| ″ | ev_charger_supply | 550 | EL-3 | untethered £350–£700, tethered £450–£800 | |
| ″ | ev_load_management (80 A) | 180 | EL-5, EL-1 | £118.80 + 1 hour at £45–£75 | derived |
| ″ | ev_supply_upgrade_60a (60 A) | 1000 | EL-6 | "£1,000 upgrade to your supply" | allowance, like the US line |
| ″ | siteVisit.estimateAbove | 2500 | EL-3 | typical ~£1,150 | derived: about 2x |

### plumbing-uk.ts (`plumbing-fixtures-uk`, "Plumbing (UK)")

| template | price line | £ value | source key | source | note |
|---|---|---|---|---|---|
| Toilet, Tap and Waste Disposal Replacement | toilet_install (each) | 150 | PL-1 | £100–£200 | midpoint |
| ″ | toilet_supply (each) | 175 | PL-1 | close-coupled £100–£250 | midpoint |
| ″ | tap_install (each) | 90 | PL-2 | £60–£130 | midpoint, rounded |
| ″ | tap_supply (each) | 70 | PL-2 | mixer £40–£100 | midpoint |
| ″ | disposal_install (each) | 130 | PL-3 | labour £50–£100 + removal £20–£50 | upper half: replacement includes the old unit |
| ″ | disposal_supply (each) | 150 | PL-3 | unit £70–£150; InSinkErator from £100 | top of MyBuilder's range, a branded unit |
| ″ | baseFee (call-out) | 70 | PL-4 | £60–£110 | lower end: a call-out added to every job |
| ″ | minimumCharge | 150 | PL-4 | call-out + first hour (£45–£70/h) | derived, rounded up |
| ″ | add-on Isolation valve replacement | 35 | PL-5 | £60 for two valves | per valve, rounded up |
| ″ | siteVisit.estimateAbove | 1500 | PL-1, PL-2 | typical 1–2 toilets plus taps ~£500–£800 | derived: about 2x |

### Ids renamed, and why

- water-heater: connection steps `connect_natural_gas` / `connect_propane` / `connect_electric` → `connect_indirect` / `connect_direct` /
  `connect_heat_pump` (UK cylinders are heated by a boiler coil, an immersion, or a heat pump; gas/propane heaters are not the UK job).
  Tank ids follow the litre sizes (`tank_120` … `tank_300`; six sizes instead of four, as UK cylinders come in more sizes; 10 price lines,
  the maximum). Signal keys `tank_capacity` and `water_heater_fuel` kept (values now litres and heat sources). Add-on id
  `addon_seismic_straps` → `addon_discharge_pipe` (no seismic strapping in the UK); `addon_expansion_tank`, `addon_drain_pan` kept.
- hvac: signal keys `ac_tonnage` → `ac_size_kw`, `heat_pump_tonnage` → `heat_pump_size_kw`, `furnace_input_btu` → `boiler_output_kw` (US
  units / US-only equipment). Size step ids renamed to kW (`ac_2_5kw` …, `hp_5kw` … `hp_16kw`, `boiler_24_26kw` …). `furnace_removal` →
  `boiler_removal`; photo angle id `furnace` → `whole_boiler`. Kept: `ac_removal`, `hp_removal`, `indoor_location`, all `ms_*` ids,
  `addon_line_set`, `addon_line_set_cover`, `addon_thermostat` (on the AC replacement it now carries the Wi-Fi control add-on; the id is
  internal), `addon_condensate_pump`, `addon_dedicated_circuit`. AC sizes: 4 instead of 7 tonnages (UK domestic splits are 2.5/3.5/5/7 kW;
  larger is a site visit). Heat pump: 7 bands. Boiler: 5 bands like the furnace's 5.
- electrical: signal `panel_amps` → `main_fuse_amps` (UK reads the main fuse on the cut-out, not a panel); values 60/80/100 A.
  `panel_200a` → `consumer_unit`; `service_entrance_60a` → `meter_tails_60a`; `ev_service_upgrade_60a` → `ev_supply_upgrade_60a`;
  field `run_length_ft` → `run_length_m` (first 10 m included instead of 25 ft). Load management now triggers on 80 A (US: 100 A),
  because 100 A is the normal UK supply. Kept: `ev_install`, `ev_extra_run`, `ev_charger_supply`, `ev_load_management`, `charger_supply`,
  `addon_surge`, photo angle ids `rating_plate`, `panel_open`, `meter`, `charger_spot`.
  ADDED for the UK consumer unit: question `cu_circuits` ("How many switches (circuits) are in your fuse box?", required, critical) and
  line `consumer_unit_extra_ways` (£85 per circuit over 10). The US panel service has no question; the T-226 test requires at least one
  per UK service, and the number of circuits is what really sizes a UK consumer unit job (EL-1 prices by ways).
- plumbing: item key `faucet` → `tap` (so `tap_install`, `tap_supply`, `tap_count`). `toilet_*`, `disposal_*`, `fixture_supply`,
  `addon_shutoff` and angle ids kept.

### Wording choices and things the owner should look at

- The water heater pack is unvented cylinders only, like for like. Vented-to-unvented conversion is excluded (it is the common upsell; a
  separate service later). Combi boilers sit in the heating pack.
- HVAC: the four US services map to AC replacement (for central AC), heat pump replacement (like for like), combi boiler replacement (for
  the gas furnace) and AC installation (for the mini-split). Most UK heat pump work is NEW installs replacing a gas boiler with the £7,500
  Boiler Upgrade Scheme grant; that needs a heat loss survey and does not fit label-reading. A "new heat pump" template is a candidate for
  the v2 backlog. The heat pump replacement scope says the BUS grant does not apply to a heat pump replacing a heat pump.
- Boiler sizes are read from the model name on the front (Greenstar 30i, ecoTEC plus 832, Logic Max Combi2 C30, Baxi 836) or a kW line
  on the data plate. The plate lists several kW figures (heat input, central heating output, hot water output); the plain-kW rule is
  last and may pick the central heating output, which is lower: it can under-band. The owner should check against real plates.
- Heat pump plates print both "rated power input" and heating capacity; the printed rule only accepts numbers that are in the size table,
  and a model-number rule follows (Vaillant VWL, Mitsubishi Ecodan PUZ/PUHZ, Daikin Altherma E?LA/ERGA, Samsung AE…R). Checked by hand
  against sample strings (below), not real photos.
- Electrical: the main fuse is read from the network operator's sealed cut-out; the photo guidance says not to touch it. The 60 A
  "supply upgrade allowance" (£1,000, E.ON) is cautious: network operators often upgrade a main fuse for free, and load management can
  avoid it. The owner may prefer to lower it.
- Multipliers (Loft ×1.2 for cylinders; Loft ×1.15, Basement or cellar ×1.1 for heating) are judgement, carried from the US pack.
- All four packs keep `minPhotos: 0`, like the US ones (photo rule passes).

## Garage doors, fencing, rubbish removal and jet washing

Files (all in `apps/web/src/lib/vertical-packs/`): `garage-doors-uk.ts` (`garageDoorsPackUK`, id `garage-doors-uk`),
`fencing-uk.ts` (`fencingPackUK`, id `fencing-uk`), `junk-removal-uk.ts` (`junkRemovalPackUK`, id `junk-removal-uk`),
`pressure-washing-uk.ts` (`pressureWashingPackUK`, id `pressure-washing-uk`). Registered in `index.ts` behind the switch.

Research date: 2 December 2026. All figures are consumer prices as shown in UK cost guides (inc. VAT where stated).
Checkatrade pages refuse automated fetching (HTTP 403), so Checkatrade figures below come from search-result
summaries only and are used as support, never as the only source where avoidable.

### Sources

| key | source | what it says | date |
|---|---|---|---|
| GD-1 | https://myjobquote.co.uk/costs/garage-door-replacement | Supply and fit: up-and-over single £770–£990, double £1,100–£1,500; roller single £1,100–£1,550, double £1,500–£2,300; sectional single £1,200–£1,650, double £1,600–£2,500; most double doors up to £4,100 | updated 26/11/2026 |
| GD-2 | https://less.co.uk/home-improvements/garage-doors/cost | Up-and-over single £900–£1,500 (avg £950), double from £1,500; electric opener on an existing door £450–£600 (avg £500); single spring £120–£190; pair of springs about £260; cable £120–£150; old door removal "usually included" | updated 23/11/2026 |
| GD-3 | Web search summary of UK garage door guides (query "disposal of old garage door … cost £50 £150 UK", 2/12/2026): "Most installers charge £50–£150 to remove and dispose of the old door"; the page behind the quote was not identified (homebuilding.co.uk 2023 gives no price; garolla.co.uk and GD-2 say removal is usually included) | 2026 search |
| FEN-1 | https://www.myjobquote.co.uk/costs/replacing-garden-fences | Installed garden fence £110–£120 per metre; average fence about £1,500; 3ft panels £25–£35 vs 6ft £45–£55 (materials); hang a new garden gate £200–£700 | updated 30/09/2026 |
| FEN-2 | Web search summary of composite fencing guides (myjobquote composite-fencing, mybuilder, trade2base, bestbuilders), 2/12/2026: typical fitted composite £85–£150 per metre; mid-range capped composite £100–£130; planning range £100–£150 | 2026 |
| FEN-3 | https://www.myjobquote.co.uk/costs/chain-link-fencing | Chain link labour + materials per metre (excl. posts, gates): PVC-coated 1m £25–£35, 1.5m £35–£45, 2m £45–£55; galvanised 2m £45–£60; chain link gate about £230 (4ft) to £300 (6ft) | updated 08/10/2026 |
| FEN-4 | https://www.mybuilder.com/gardening-landscaping/price-guides/garden-fence-cost (via search summary): "most contractors charge £20–£30 per metre for removal and disposal"; MJQ (FEN-1) about £35 per 1.83 m panel = about £19/m | 2026 |
| FEN-5 | Search summary, 2/12/2026: no UK guide gives a set slope percentage; sloped gardens needing stepped panels raise labour; uneven ground £10–£50 per metre extra (horse-fencing guide) | 2026 |
| JR-1 | https://www.fantasticservices.com/cost-guides/waste-removal/rubbish-removal/ | Rest of UK, inc VAT: minimum (~1 m³) £60–£100; small load £60–£150; quarter £90–£150; half £150–£250; three-quarter £220–£340; full (~12 m³) £250–£400+; London/SE 20–30% higher | 2026 (© 2026, "market research 2026") |
| JR-2 | Checkatrade house clearance cost guide (search summary): quarter van £175, half £325, three-quarter £400, full £595 | Jan 2025 |
| JR-3 | https://www.mybuilder.com/demolition-clearance/price-guides/garbage-removal-price (search summary): full van load (6–10 m³) £350–£500 | 2026 search |
| JR-4 | Checkatrade man-and-van guide (search summary): about £64 per hour, one operative | 2026 |
| JR-5 | Checkatrade furniture disposal guide (search summary): mattress £40 per item, fridge £50 per item; councils 2026: Bromsgrove fridge freezer £26, mattress £13–£39; Slough fridge £27 | May 2024 (Checkatrade) |
| PW-1 | https://www.myjobquote.co.uk/costs/power-wash-a-driveway | Driveway cleaning: small (~30 m²) £100–£160; medium (~60 m²) £150–£250; large (~90 m²) £225–£350; average £300 | updated 23/09/2026 |
| PW-2 | https://www.myjobquote.co.uk/costs/pressure-washing | Patio 15 m² £90–£150, 30 m² £150–£250, 45 m²+ £250–£400; walls single wall £150–£250 (light) / £250–£400 (heavy), per wall £200–£400, full property £600–£1,200; paths 10 m² £50–£90, 20 m² £100–£180; decking £8–£14/m²; gutters and fascia semi-detached £100–£150 | updated 08/10/2026 |
| PW-3 | https://www.bestbuilders.co.uk/costs/driveway-cleaning-cost-uk | Re-sanding block paving £5–£10/m², add £200–£500 per drive; bestbuilders June 2026 block paving guide: professional re-sand £180–£280 typical drive | updated 18/08/2026 |

No 2024/2025 figure is used alone, except JR-5 (Checkatrade May 2024): +about 10% for 2024->2026 (CPIH roughly
3–4% a year), rounded to £5.

### garage-doors-uk.ts

| template | price line | £ value | source key | note |
|---|---|---|---|---|
| Garage Door Replacement | door_removal | 100 | GD-3 | middle of £50–£150; GD-1/GD-2 say often included: owner to judge |
| Garage Door Replacement | door_single (steel up-and-over) | 850 | GD-1, GD-2 | total with removal £950 = GD-2 average, top of GD-1 range |
| Garage Door Replacement | door_double (steel up-and-over) | 1,400 | GD-1, GD-2 | total £1,500 = top of GD-1, bottom of GD-2 |
| Garage Door Replacement | add-on Electric opener | 500 | GD-2 | GD-2 average |
| Garage Door Replacement | multiplier Insulated roller ×1.5 | (×) | GD-1 | roller mid / up-and-over mid: single 1,325/880 = 1.51, double 1,900/1,300 = 1.46 |
| Garage Door Replacement | multiplier Insulated sectional ×1.6 | (×) | GD-1 | single 1,425/880 = 1.62, double 2,050/1,300 = 1.58 |
| Garage Door Replacement | siteVisit.estimateAbove | 5,000 | derived | about 2x a double sectional (£2,400) from GD-1 |
| Garage Door Spring Replacement | spring_one | 150 | GD-2 | within £120–£190 |
| Garage Door Spring Replacement | spring_two | 260 | GD-2 | "about £260" |
| Garage Door Spring Replacement | add-on New cables | 120 | GD-2 | bottom of £120–£150 (standalone price; as an extra on a spring visit it may be lower) |
| Garage Door Spring Replacement | siteVisit.estimateAbove | 1,000 | derived | above any spring job; about the price of a new single door (GD-1/GD-2) |

### fencing-uk.ts

| template | price line | £ value | source key | note |
|---|---|---|---|---|
| Fence Installation | fence_wood (Timber panels or closeboard), per m, 1.2 m | 95 | FEN-1 | 1.8 m figure £110–£120 /1.18 ≈ £95 |
| Fence Installation | fence_composite, per m, 1.2 m | 110 | FEN-2 | 1.8 m planning figure £130 /1.18 ≈ £110 |
| Fence Installation | fence_chain_link, per m, 1.2 m | 45 | FEN-3 | 1.8 m ≈ £53 with posts; 1.5m band £35–£45 |
| Fence Installation | fence_1_8m (+18%) | (%) | FEN-1, FEN-3 | derived: taller panels/mesh and longer posts; gives 1.8 m £112 / £130 / £53 per m, matching the sources |
| Fence Installation | fence_slope (+10%) | (%) | FEN-5 | kept from US; no UK guide gives a percentage |
| Fence Installation | fence_gate | 300 | FEN-1, FEN-3 | FEN-1 £200–£700; chain link gate £230–£300 |
| Fence Installation | fence_removal, per m | 20 | FEN-4 | bottom of £20–£30/m; MJQ panel price ≈ £19/m |
| Fence Installation | siteVisit.estimateAbove | 3,000 | derived | about 2x the average fence (£1,500, FEN-1) |

### junk-removal-uk.ts

| template | price line | £ value | source key | note |
|---|---|---|---|---|
| Rubbish Removal | minimumCharge | 90 | JR-1 | top of minimum £60–£100 |
| Rubbish Removal | junk_few | 90 | JR-1 | same as the minimum |
| Rubbish Removal | junk_quarter | 150 | JR-1, JR-2 | top of JR-1 £90–£150; JR-2 £175 |
| Rubbish Removal | junk_half | 250 | JR-1, JR-2 | top of JR-1; JR-2 £325 |
| Rubbish Removal | junk_three_quarter | 330 | JR-1, JR-2 | JR-1 £220–£340; JR-2 £400 |
| Rubbish Removal | junk_full | 420 | JR-1, JR-3 | JR-1 £250–£400+; JR-3 £350–£500 |
| Rubbish Removal | junk_inside | 30 | JR-4 | derived: about half an hour at £64/h |
| Rubbish Removal | junk_stairs | 60 | JR-4 | derived: about an hour at £64/h |
| Rubbish Removal | junk_mattress, each | 45 | JR-5 | £40 (May 2024) +about 10% to 2026 |
| Rubbish Removal | junk_appliance (fridge or freezer), each | 55 | JR-5 | £50 (May 2024) +about 10% to 2026 |
| Rubbish Removal | siteVisit.estimateAbove | 1,000 | derived | about 2x a full van with extras (JR-1/JR-3) |

Prices are rest-of-UK; London and the South East run 20–30% higher (JR-1).

### pressure-washing-uk.ts

| template | price line | £ value | source key | note |
|---|---|---|---|---|
| Jet Washing | minimumCharge | 100 | PW-1 | bottom of the smallest driveway band |
| Jet Washing | pw_driveway_up_to_30_m | 130 | PW-1 | middle of £100–£160 |
| Jet Washing | pw_driveway_30_to_60_m | 200 | PW-1 | middle of £150–£250 |
| Jet Washing | pw_driveway_over_60_m | 290 | PW-1 | middle of £225–£350 |
| Jet Washing | pw_patio_up_to_15_m | 120 | PW-2 | middle of £90–£150 |
| Jet Washing | pw_patio_15_to_30_m | 200 | PW-2 | middle of £150–£250 |
| Jet Washing | pw_patio_over_30_m | 325 | PW-2 | middle of £250–£400 |
| Jet Washing | pw_walls_one_wall | 250 | PW-2 | £150–£400 per wall |
| Jet Washing | pw_walls_whole_house | 900 | PW-2 | middle of £600–£1,200 |
| Jet Washing | pw_walkways_yes (paths or steps) | 90 | PW-2 | between 10 m² (£50–£90) and 20 m² (£100–£180) |
| Jet Washing | add-on Block paving re-sanding | 250 | PW-3 | £200–£500 per drive; £180–£280 typical |
| Jet Washing | add-on Gutter and fascia clean | 125 | PW-2 | middle of semi-detached £100–£150 |
| Jet Washing | siteVisit.estimateAbove | 2,000 | derived | about 2x a whole-house wall clean plus a large drive (PW-1, PW-2) |

### Ids renamed, and why
- fencing: field `fence_length_ft` -> `fence_length_m` (metres); step `fence_vinyl` -> `fence_composite` (UK buys
  composite, not vinyl); step `fence_4ft` (−15% for 4 ft) -> `fence_1_8m` (+18% for 1.8 m): the T-226 test requires
  every price line above 0, including percentages, so the lower-fence minus line became a taller-fence plus line,
  with the per-metre rates set at 1.2 m. unitType/unitLabel `ft` -> `m`.
- pressure washing: field `pw_siding` -> `pw_walls` (no "siding" in UK homes; walls or render); step ids follow
  the size labels, so they are now `pw_driveway_up_to_30_m`, `pw_patio_15_to_30_m`, `pw_walls_one_wall`, etc. The
  id rule strips non-alphanumerics with a space+trim instead of a trailing-underscore regex (the test bans "$" in
  the source). Add-on ids `addon_sealing_prep` -> `addon_resanding`, `addon_gutter_brightening` -> `addon_gutter_clean`.
- garage doors: no ids changed. Constants INSULATED/COMPOSITE became ROLLER/SECTIONAL (code names only).
- junk removal: no ids changed (`junk_appliances` now means fridges or freezers).

### Wording choices / for the owner to look at
- Garage doors: the base door is a steel up-and-over (the usual UK door), not a non-insulated sectional; style
  options "Steel up-and-over", "Insulated roller", "Insulated sectional". Sizes in metres (UK trade still often
  says 7ft/8ft single, 14ft/16ft double). Springs: "How many springs does the door have?" (UK up-and-over doors use
  side springs, sectional doors torsion springs), so "torsion" is gone from the wording.
- Garage door removal at £100 though several UK suppliers include it: owner may set it lower or explain it.
- Fencing: material answers "Timber panels or closeboard", "Composite", "Chain link"; heights 1.2 m / 1.8 m;
  "Planning permission" and "A boundary survey" in exclusions (UK words for permits/property survey).
- Rubbish removal: "van" loads (UK man-and-van); helpText "A full van is about a single garage full, or two to
  three builder's skips" (JR-1 full ~12 m³; a 6-yard skip ~4.6 m³). Stairs answer "Upstairs, in the loft or in a
  cellar". Fridge line wording: gas recovered (WEEE). AC units dropped (rare in UK homes).
- Jet washing: service name "Jet Washing", pack "Pressure and jet washing (UK)". Sizes are m² bands (sources price
  by m² band); the brief's per-m² is honoured as bands because the US mechanism is tiers. Sealing-prep add-on
  became block paving re-sanding (the usual UK extra after a jet wash). Labels now end with "?" ("How big is the
  driveway?") as the T-226 test requires.
- All prices are rest-of-UK; London/SE businesses will want +20–30%.

## Cleaning, removals, pest control and roofing

Files written (all new, data only):
- apps/web/src/lib/vertical-packs/cleaning-uk.ts      export `cleaningPackUK`     id `cleaning-uk`
- apps/web/src/lib/vertical-packs/moving-uk.ts        export `movingPackUK`       id `moving-uk`
- apps/web/src/lib/vertical-packs/pest-control-uk.ts  export `pestControlPackUK`  id `pest-control-uk`
- apps/web/src/lib/vertical-packs/roofing-uk.ts       export `roofingPackUK`      id `roofing-uk`

Price basis: all figures are VAT-inclusive consumer prices, national (outside London) 2026 rates, rounded to £5/£10.
Every source below is a 2026 guide, so no inflation adjustment was applied. Checkatrade and MyBuilder pages
refuse automated fetches (HTTP 403); where a Checkatrade figure is used it was read from search-result
extracts, and a second source is always given beside it.

### Source keys

| key | source | what it says (date) |
|---|---|---|
| CLN-REG | https://www.fantasticservices.com/cost-guides/cleaning/regular-cleaning/ | 2026 guide (related guides dated July 2026): domestic cleaners £13–£25/h, national average ~£19/h; one-off clean £60–£120 outside London; weekly visit by size outside London: 1 bed 1 bath £30–£55, 2 bed £40–£70, 3 bed 2 bath £50–£85, 4 bed £65–£110; weekly ~3 h £45–£75, fortnightly £50–£80; each extra bedroom/bathroom ~+30 min |
| CLN-DEEP | https://www.fantasticservices.com/cost-guides/cleaning/deep-cleaning/ | 2026 guide: deep clean outside London 1-bed from £180, 2-bed £200–£300, 3-bed £250–£380, 4-bed £400–£600; oven interior £45–£90; fridge/freezer interior £20–£40; bathroom deep clean £50–£100 |
| CLN-EOT | https://www.fantasticservices.com/cost-guides/cleaning/end-of-tenancy/ | 2026 guide, "include VAT, 2026 market rates": end of tenancy outside London 1-bed £150–£200, 2-bed £200–£300, 3-bed £300–£450; fixed "from" 1-bed £238, 2-bed £275, 3-bed £337; oven £50–£75; interior windows whole flat £20–£45; carpet £25–£40 per room (+£30 on their fixed price) |
| CLN-BARK | https://www.bark.com/en/gb/moving-buying-home-hub/end-of-tenancy-cleaning-price-guide/ | 2026: end of tenancy UK average 1-bed £170, 2-bed £210 (ex VAT) — cross-check only |
| MOV-HOA | https://hoa.org.uk/advice/guides-for-homeowners/i-am-buying/how-much-do-removals-cost | updated 19 Oct 2026, Reallymoving Aug 2026 data inc VAT, local move within 25 km: 1-bed £330, 2-bed £543 (FAQ £603), 3-bed £792 (FAQ £867), 4-bed £1,169; two-hour minimum and two removal men usual; packing 3-bed £400–£500 |
| MOV-FS | https://www.fantasticservices.com/cost-guides/removals/home-removals/ | 2026 guide inc VAT: local removal outside London studio/1-bed £300–£700, 2-bed £500–£1,200, 3-bed £900–£1,800, 4-bed+ £1,500–£2,500; a 3rd-floor flat with no lift adds "an hour or more of labour"; packing £250–£500 |
| MOV-PACK | https://www.fantasticservices.com/cost-guides/removals/packing-service/ | 2026 guide, labour inc VAT, outside London: full pack 1-bed £150–£300, 2-bed £250–£400, 3-bed £400–£500, 4-bed+ £500–£800; fragile-only pack 1-bed £80–£150; materials 1-bed £30–£70, 3-bed £80–£150 |
| MOV-HOUR | Checkatrade man and van guide https://www.checkatrade.com/blog/cost-guides/man-van-prices/ (updated May 2026, via search extract) | 1 mover + van ~£64/h (£35–£93), 2 movers ~£78/h (£50–£105), 3 movers ~£94/h (£68–£120). Cross-check: Fantastic Services man and van 2026, two people + van £50–£80/h outside London inc VAT; London 2 men + Luton £85–£100 (vanthatsquick, Jan 2026) |
| MOV-PIANO | https://www.removalreviews.co.uk/move/moving-a-piano | updated 3 Sep 2025: a removal firm moves a small upright piano for £180–£320 |
| PST-FS | https://www.fantasticservices.com/cost-guides/pest-control/ | 2026 guide inc VAT: ants £100–£200, fleas £100–£220, cockroaches £100–£280, spiders £90–£200 per treatment; wasp nest £80–£200 (FAQ "from around £119"); mice £120–£300, "from £178 for two to three visits" |
| PST-PLAN | same page, plan table | starting prices, 2 visits (initial + follow-up): 1-bed £184, 2-bed £194, 3-bed £219, 4-bed £249; 3 visits: 3-bed £299 (so one more follow-up ≈ £80) |
| PST-RODENT | Checkatrade pest control cost guide (2026, via search extract) https://www.checkatrade.com/blog/cost-guides/pest-control-cost/ | rats or mice, two visits £120–£240, average £180. Cross-check: Fantastic mice from £178 for 2–3 visits; Rated People 2026 usual rat course ~£180 |
| PST-PROOF | https://www.fantasticservices.com/cost-guides/pest-control/pest-proofing/ | 2026, inc VAT: small job (a few entry points) £150–£250; air brick cover £30–£60 each; pipe penetration £40–£90 |
| PST-SURVEY | https://www.fantasticservices.com/cost-guides/pest-control/pest-inspection/ | 2026, inc VAT: standard home survey £80–£120; pre-purchase or mortgage report £120–£180; lofts, cellars add time (no separate price) |
| PST-RATE | Checkatrade pest control cost guide (2026, via search extract) | pest control specialist about £230 a day (≈ £30/h); £40 = about an hour more on site plus access kit, rounded |
| RF-MJQ-REP | https://www.myjobquote.co.uk/costs/roof-maintenance (updated 6 Oct 2026) | slipped/broken tiles (5–10) £150–£350; lead flashing £250–£700, chimney flashing £300–£800; minor leak £150–£400, major £400–£1,200+; retile £100–£140/m²; labour £30–£45/h; taller homes add "several hundred pounds or more"; scaffolding £600–£1,000/week. VAT basis not stated (treated as consumer price) |
| RF-MJQ-SURV | https://www.myjobquote.co.uk/costs/roof-survey (updated 12 Oct 2026) | basic visual inspection £100–£200; full roof survey £250–£400; emergency inspection £250–£450; average ~£300; cherry picker hire £150–£300/day |
| RF-MJQ-EMG | https://www.myjobquote.co.uk/costs/emergency-roofer (22 Oct 2026) | temporary roof repairs incl. tarpaulin £150–£500; call-out £150–£300 |
| RF-BB-M2 | https://www.bestbuilders.co.uk/guides/costs/how-much-does-a-new-roof-cost-per-m2-in-2026-uk (updated 23 Aug 2026) | ex VAT, scaffolding excluded: concrete interlocking £85–£170/m², natural slate £140–£280/m²; scaffolding on a semi £900–£2,500; dry ridge/verge £450–£1,400 (itemised example £1,150) |
| RF-BB-SEMI | https://www.bestbuilders.co.uk/costs/roof-replacement-cost-uk (June 2026, via search extract) | 3-bed semi (~70 m² roof) concrete tile £6,500–£11,500, mid ~£9,000 |

### cleaning-uk.ts
| template | price line | £ value | source key | note |
|---|---|---|---|---|
| One-Off House Clean | minimumCharge | 75 | CLN-REG | one-off clean £60–£120 |
| One-Off House Clean | hc_common (fixed) | 40 | CLN-REG | 1 bed 1 bath = 40+15+20 = £75; 3 bed 2 bath = £125, top of the one-off range, ~5 h at the £23/h Fantastic rate |
| One-Off House Clean | hc_bedroom (per bedroom) | 15 | CLN-REG | ~30 min per room at ~£25–£30/h |
| One-Off House Clean | hc_bathroom (per bathroom) | 20 | CLN-REG | as above, bathrooms take longer |
| One-Off House Clean | add-on Inside the oven | 60 | CLN-DEEP | £45–£90; CLN-EOT £50–£75 |
| One-Off House Clean | add-on Inside the fridge | 30 | CLN-DEEP | £20–£40 |
| One-Off House Clean | estimateAbove | 400 | derived | about 2x a 3-bed one-off (CLN-REG) + extras |
| Deep or End of Tenancy | minimumCharge | 180 | CLN-DEEP | 1-bed deep clean from £180 |
| Deep or End of Tenancy | dc_common_deep | 90 | CLN-DEEP | 3 bed 2 bath deep = 90+135+100 = £325 (range £250–£380) |
| Deep or End of Tenancy | dc_common_move_out (end of tenancy) | 130 | CLN-EOT | 3 bed 2 bath = £365 (range £300–£450); 1 bed 1 bath = £225 (FS fixed from £238) |
| Deep or End of Tenancy | dc_bedroom | 45 | CLN-DEEP, CLN-EOT | |
| Deep or End of Tenancy | dc_bathroom | 50 | CLN-DEEP | bathroom deep clean £50–£100 |
| Deep or End of Tenancy | add-on Inside windows | 40 | CLN-EOT | whole flat £20–£45 |
| Deep or End of Tenancy | add-on Carpet clean, one room | 30 | CLN-EOT | £25–£40 per room; FS fixed +£30 |
| Deep or End of Tenancy | estimateAbove | 700 | derived | about 2x the typical 3-bed job |
| Regular House Cleaning | minimumCharge | 45 | CLN-REG | weekly visit £45–£75; about 2 h |
| Regular House Cleaning | rc_common | 30 | CLN-REG | 3 bed 2 bath = 30+30+30 = £90 per visit at four-weekly; weekly −15% = £77 (range £50–£85); fortnightly −10% = £81 (range £50–£80); 1 bed 1 bath weekly = £47 (range £30–£55) |
| Regular House Cleaning | rc_bedroom | 10 | CLN-REG | |
| Regular House Cleaning | rc_bathroom | 15 | CLN-REG | |
| Regular House Cleaning | add-ons oven / fridge | 60 / 30 | CLN-DEEP | as above |
| Regular House Cleaning | estimateAbove | 250 | derived | about 2x the 4-bed weekly visit |

### moving-uk.ts
| template | price line | £ value | source key | note |
|---|---|---|---|---|
| Local House Removal | mv_one_bed | 400 | MOV-HOA, MOV-FS | between the HOA average £330 and FS mid (£500); rounded |
| Local House Removal | mv_two_bed | 650 | MOV-HOA, MOV-FS | HOA £543/£603; FS £500–£1,200 |
| Local House Removal | mv_three_bed | 950 | MOV-HOA, MOV-FS | HOA £792/£867; FS £900–£1,800 (its low end) |
| Local House Removal | mv_four_bed | 1,400 | MOV-HOA, MOV-FS | HOA £1,169/£1,196; FS £1,500–£2,500 |
| Local House Removal | minimumCharge | 400 | MOV-HOA, MOV-FS | the smallest removal, as the US pack does |
| Local House Removal | mv_stairs_one | 40 | MOV-HOUR, MOV-FS | ~half an hour of a 2-person crew at £78/h |
| Local House Removal | mv_stairs_two | 80 | MOV-FS, MOV-HOUR | "an hour or more of labour" for an upper flat with no lift |
| Local House Removal | mv_travel_mid | 60 | MOV-HOUR | ~45 min of 2 people and van (£78 x 0.75 = £58) |
| Local House Removal | mv_travel_far | 120 | MOV-HOUR | ~1.5 h (£117) |
| Local House Removal | add-on Piano or safe | 180 | MOV-PIANO | low end of £180–£320 for a small upright |
| Local House Removal | estimateAbove | 2,000 | derived | about 2x the 3-bed removal |
| Removals Packing Service | pk_one_bed / two / three / four | 225 / 325 / 450 / 650 | MOV-PACK | mid of each band (1-bed £150–£300, 2-bed £250–£400, 3-bed £400–£500, 4-bed £500–£800); 3-bed matches HOA £400–£500 |
| Removals Packing Service | minimumCharge | 225 | MOV-PACK | the smallest home |
| Removals Packing Service | pk_materials | 25 % | MOV-PACK | a percentage (not money): materials £30–£150 against £225–£450 of packing ≈ 15–30 % |
| Removals Packing Service | add-on TV, mirror and picture wraps | 90 | MOV-PACK | fragile-only packing from £80 (1-bed) |
| Removals Packing Service | estimateAbove | 1,000 | derived | about 2x the 3-bed packing price |
| Man and Van by the Hour | lb_one (1 person and a van) | 65 /h | MOV-HOUR | Checkatrade avg £64 |
| Man and Van by the Hour | lb_two (2 people and a van) | 80 /h | MOV-HOUR | avg £78; FS £50–£80 |
| Man and Van by the Hour | lb_three (3 people and a Luton van) | 95 /h | MOV-HOUR | avg £94 |
| Man and Van by the Hour | minimumCharge | 130 | MOV-HOUR, MOV-HOA | 1 person for the usual two-hour minimum |
| Man and Van by the Hour | estimateAbove | 800 | derived | about a full day (8 h) of the largest crew |

### pest-control-uk.ts
| template | price line | £ value | source key | note |
|---|---|---|---|---|
| Insect Pest Treatment | gp_small (1 or 2 bedrooms) | 110 | PST-FS, PST-PLAN | per-treatment £90–£220; spread by size as in PST-PLAN (+35 % from 1-bed to 4-bed) |
| Insect Pest Treatment | gp_medium (3 bedrooms) | 140 | PST-FS, PST-PLAN | Checkatrade fleas avg £150 as cross-check |
| Insect Pest Treatment | gp_large (4 bedrooms) | 170 | PST-FS, PST-PLAN | |
| Insect Pest Treatment | gp_very_large (5+ bedrooms) | 200 | PST-FS, PST-PLAN | top of the ants band |
| Insect Pest Treatment | add-on Follow-up visit | 80 | PST-PLAN | 3-visit plan £299 − 2-visit plan £219 for a 3-bed |
| Insect Pest Treatment | add-on Wasp or hornet nest treatment | 80 | PST-FS | low end of £80–£200, as the technician is already there |
| Insect Pest Treatment | estimateAbove | 500 | derived | about 2.5x the largest home |
| Rat and Mouse Control | rd_first_visit | 180 | PST-RODENT | Checkatrade avg £180; Fantastic mice from £178 |
| Rat and Mouse Control | rd_loft | 40 | PST-RATE | about an hour more on site |
| Rat and Mouse Control | rd_underfloor | 40 | PST-RATE | as above |
| Rat and Mouse Control | rd_exclusion | 200 | PST-PROOF | small job, a few entry points, £150–£250 |
| Rat and Mouse Control | estimateAbove | 800 | derived | about 2x the largest job (180+40+200) |
| Pest Survey | ti_own_home | 100 | PST-SURVEY | £80–£120 |
| Pest Survey | ti_report | 150 | PST-SURVEY | pre-purchase or mortgage report £120–£180 |
| Pest Survey | ti_underfloor | 40 | PST-RATE | cellars add time (no figure on the page) |
| Pest Survey | minimumCharge | 100 | PST-SURVEY | the plain survey |
| Pest Survey | estimateAbove | 400 | derived | about 2x the report survey + extras |

### roofing-uk.ts
| template | price line | £ value | source key | note |
|---|---|---|---|---|
| Roof Repair | rr_tiles | 250 | RF-MJQ-REP | £150–£350 for 5–10 tiles |
| Roof Repair | rr_flashing | 450 | RF-MJQ-REP | lead £250–£700, chimney £300–£800 |
| Roof Repair | rr_leak | 400 | RF-MJQ-REP | minor £150–£400, average leak £375 (search extract) |
| Roof Repair | rr_area (up to 10 m²) | 1,200 | RF-MJQ-REP | major £400–£1,200+; retile £100–£140/m² x 10 m² |
| Roof Repair | rr_two_story | 100 | RF-MJQ-REP | ~2.5 h at £30–£45/h |
| Roof Repair | rr_three_story | 300 | RF-MJQ-SURV, RF-MJQ-REP | access platform £150–£300/day; "several hundred pounds" |
| Roof Repair | minimumCharge | 250 | RF-MJQ-REP | the smallest repair |
| Roof Repair | add-on Emergency temporary cover | 250 | RF-MJQ-EMG | £150–£500 |
| Roof Repair | estimateAbove | 1,500 | derived | above the larger-area repair |
| Tiled Roof Replacement | ROOF_RATE rp_known_m2 (per m² of roof) | 150 | RF-BB-M2, RF-BB-SEMI | concrete £85–£170/m² ex VAT + scaffolding; check: 3-bed semi ~60 m² roof x £150 = £9,000 = RF-BB-SEMI mid |
| Tiled Roof Replacement | rp_one (bungalow, per m² floor) | 195 | RF-BB-M2 | 150 x 1.3 |
| Tiled Roof Replacement | rp_two (per m² floor) | 100 | RF-BB-M2 | 150 x 1.3 / 2 = 97.5, rounded up as the US pack does |
| Tiled Roof Replacement | rp_three (per m² floor) | 65 | RF-BB-M2 | 150 x 1.3 / 3 |
| Tiled Roof Replacement | rp_garage_* (per m² garage floor) | 195 | RF-BB-M2 | the bungalow rate, as the US pack |
| Tiled Roof Replacement | rp_slate | +60 % | RF-BB-M2 | percentage: slate £140–£280 vs concrete £85–£170 |
| Tiled Roof Replacement | minimumCharge | 5,000 | derived | ~33 m² of roof at £150 (a small bungalow) |
| Tiled Roof Replacement | add-on Dry ridge and verge | 700 | RF-BB-M2 | £450–£1,400, lower half since the ridge is redone anyway |
| Tiled Roof Replacement | estimateAbove | 5,000 | derived | equal to the minimum, as the US pack (US: 5000 = 5000): every reroof gets a site visit recommended |
| Roof Inspection | ri_general | 150 | RF-MJQ-SURV | basic visual £100–£200 |
| Roof Inspection | ri_storm | 275 | RF-MJQ-SURV | full survey £250–£400 / emergency inspection £250–£450, lower part |
| Roof Inspection | ri_sale | 325 | RF-MJQ-SURV | full survey mid; average ~£300 |
| Roof Inspection | ri_tall | 100 | RF-MJQ-REP | ~2.5 h labour |
| Roof Inspection | minimumCharge | 150 | RF-MJQ-SURV | plain inspection |
| Roof Inspection | estimateAbove | 600 | derived | about 2x the full survey |

### Ids renamed and why
- cleaning: add-on `addon_garage` (Garage sweep-out) -> `addon_carpet_room` (Carpet clean, one room). Garage sweep-outs are not a UK end-of-tenancy extra; carpet cleaning per room is the standard one (CLN-EOT). Option `Move-out clean` -> `End of tenancy clean`; step id `dc_common_move_out` kept.
- moving: crew step ids `lb_two/lb_three/lb_four` -> `lb_one/lb_two/lb_three` (crews of 1, 2, 3 with a van: UK man and van work). Field ids `lb_crew`, `lb_hours` kept.
- pest control: step `rd_attic` -> `rd_loft`, `rd_crawl` -> `rd_underfloor`; survey step `ti_crawl` -> `ti_underfloor`, field `ti_crawl_space` -> `ti_underfloor_space` (crawl spaces and attics are US words; UK homes have lofts and suspended floors/cellars). `ti_*` prefix kept although it came from "termite".
- roofing: step `rr_shingles` -> `rr_tiles`; field `rp_home_sqft` -> `rp_home_m2`; `rp_known_sqft` + `rp_known_squares` -> one step `rp_known_m2`, and field `rp_roof_unit` removed (see 3); `rp_second_layer` -> `rp_slate` with field `rp_layers` -> `rp_covering`. `rr_two_story`, `rr_three_story`, `rr_stories`, `rp_stories`, `ri_stories` kept (spelling only; labels say "storey"). `addon_ridge_vent` id kept, its label is now "Dry ridge and verge".

### Wording choices and things the owner should look at
- Service names (UK): One-Off House Clean, Deep or End of Tenancy Cleaning, Regular House Cleaning; Local House Removal, Removals Packing Service, Man and Van by the Hour; Insect Pest Treatment, Rat and Mouse Control, Pest Survey; Roof Repair, Tiled Roof Replacement, Roof Inspection. Pack names: Cleaning (UK), Removals (UK), Pest control (UK), Roofing (UK).
- Cleaning: "Fortnightly rate" as the step name; options keep "Every two weeks" for plain reading. Trash -> bins, counters -> worktops, stovetop -> hob, baseboards -> skirting boards, vacuuming -> hoovering, cabinets -> cupboards, mold -> mould.
- Removals: the US third service is labour-only help (customer's own truck). UK homeowners hire "man and van" (van included) far more; the third service is that, with crew sizes 1/2/3 (the 3-person option with a Luton van). Same mechanism (per hour x hours, crew picked by dropdown), the US `excluded: truck` line is gone. Distances stay in miles: UK road distances are in miles and removers quote them so. "Council parking suspensions" added to excluded (5 items).
- Pest control: NO TERMITES IN UK HOMES. The US "Termite Inspection" maps to "Pest Survey" (own home vs purchase/mortgage report), the nearest real UK service (PST-SURVEY). Home sizes by bedrooms in place of square feet (UK firms and councils price by bedrooms). General treatment renamed "Insect Pest Treatment" since rats/mice and bed bugs are separate; pest list Roaches -> Cockroaches. Wildlife exclusion says bats are protected by law.
- Roofing: UK pitched roofs are concrete/clay tiles or slate, not shingles. Replacement priced per m² of floor (the EPC figure UK owners can find), same 1.3 roof factor and per-storey rates; the rate includes scaffolding (always needed for a UK reroof), so scaffolding is in `included`. The US two-unit question (sq ft vs squares) has no UK counterpart (UK roofers use m² only, and the test bans the imperial unit words), so the known-roof-area step is a single m² line with no `when`, read from the optional `rp_roof_size` (missingMeansZero), and `rp_roof_unit` is gone: 9 price lines instead of 10. US "second layer of shingles" has no UK counterpart (tiles are never overlaid), replaced by the main UK price driver, natural slate vs concrete tiles (+60 %). `unitType` 'sqm' (as painting.ts), unit labels 'm²'. Garage sizes 3x6, 6x6, 9x6 m — many UK attached garages have flat roofs; the question says "with a pitched roof". Owner may want to check the £150/m² roof rate against local firms (London +25–40 %).
- Bungalow: the first storey option reads "One storey (bungalow)".
- Prices are national outside-London figures; London and the South East run 20–40 % higher in every source.

## Handyman, landscaping and tree care

Files (all in `apps/web/src/lib/vertical-packs/`): `handyman-uk.ts` (`handymanPackUK`, id `handyman-uk`),
`landscaping-uk.ts` (`landscapingPackUK`, id `landscaping-uk`), `tree-care-uk.ts` (`treeCarePackUK`, id `tree-care-uk`).
Same services, order, pricing models, step/field wiring as the US files. Registered in `index.ts` behind the switch.

Pricing basis: VAT-inclusive consumer prices from UK cost guides, chosen near the middle of the "rest of UK" range
(London is typically 15 to 40% higher, which the header comment says). Sources are dated 2026 (most guides on these
sites carry 2026 figures), so no inflation adjustment was applied unless the row says so. Several sites
(Checkatrade, MyBuilder, Bark) refuse automated page fetches (HTTP 403); their figures below come from search-result
summaries of those pages and are marked "(search summary)"; every price also has at least one directly fetched source.

### Source keys

| key | source (URL, what it says, date) |
|---|---|
| HM-1 | https://www.fantasticservices.com/cost-guides/handyman/handyman-prices/ — about £30/h outside London, £45–£65/h London & SE, figures "include VAT where applicable", 2026 guide. https://housekeep.com/cost-guide/handyman/handyman-service/ — £40–£90/h inc VAT (short answer £40–£75), March 2026. Checkatrade handyman cost guide (search summary) — UK average £30/h, London £50/h. |
| HM-2 | Fantastic Services (as HM-1) — minimum call-out £40–£60 outside London, usually covers the first hour; Gumtree guide https://www.gumtree.com/guides/g/how-much-handyman-charge-per-hour-in-uk.html (search summary) — minimum call-out about £40–£60. |
| HM-3 | Fantastic Services (as HM-1), rest of UK: TV wall mounting £60–£120; shelf, mirror or picture hanging £40–£80; curtain and blind fitting (incl. curtain poles) £40–£80; flat-pack assembly £40–£120. Housekeep (as HM-1), outside London inc VAT: TV mounting £60–£80, shelf £40–£80, furniture assembly £40–£120. Checkatrade (search summary): flat-pack assembly example £90 inc VAT. |
| HM-4 | https://www.myjobquote.co.uk/costs/installing-light-fittings (search summary) — £40–£80 per fitting labour, 30–60 min; Checkatrade (search summary) — replacing a light fitting around £65 (2026 guide); Fantastic Services light installation 2026 — £50–£150 per fitting outside London. |
| HM-5 | https://housekeep.com/cost-guide/handyman/door-fitting/ (search summary, March 2026) — hang a door average £105 inc VAT (£50–£160); Fantastic Services door fitting 2026 — £80–£160 rest of UK for an internal door. |
| HM-6 | https://www.checkatrade.com/blog/cost-guides/reseal-bath-cost (search summary, updated Sept 2024) — £50–£100 professional reseal; Checkatrade how-to reseal page — average about £85; https://www.bookabuilderuk.com/blog/replace-bathroom-sealant-prevent-mould (search summary, 2026 figures) — £80–£140 labour outside London. |
| LA-1 | https://www.fantasticservices.com/cost-guides/gardening/lawn-mowing-cost/ — small lawn £20–£35, medium £30–£55, large £55–£90 per visit (rest of UK), inc VAT where applicable, 2026. https://www.bestbuilders.co.uk/costs/grass-cutting-cost-uk (search summary, Aug 2026) — up to 50 m² £15–£25, 50–150 m² £20–£40, 150–400 m² £35–£70. |
| LA-2 | Fantastic Services lawn mowing guide (as LA-1) — lawn treatment (feed, weed and moss) £30–£70 per application, rest of UK; MyBuilder lawn service guide (search summary) — combined feed, weed and moss £45–£90. |
| LA-3 | https://www.fantasticservices.com/cost-guides/gardening/garden-clearance-cost/ — small light clearance £150–£300, medium £300–£600, large/heavy (200 m²+) £600–£2,000+, rest of UK, 2026, inc VAT where applicable. Housekeep garden clearance (search summary, May 2026) — £150–£300+ typical. |
| LA-4 | Fantastic Services green waste removal (search summary, 2026) — small load £60–£100, full van up to £200; MyBuilder garden waste removal (search summary) — man-and-van single load £60–£150. |
| LA-5 | https://www.fantasticservices.com/cost-guides/gardening/hedge-trimming-cost/ — standard hedge £60–£150 rest of UK, typical about £120, inc VAT where applicable, 2026. |
| LA-6 | Bark mulch bulk bag retail: Rolawn landscaping bark bulk bag (search summary) £129.99–£164.99 inc VAT for about 0.5–0.75 m³; Quality Garden Supplies 1 m³ bag £121.29; Jewson Terralis 500 L bag covers about 10 m² (search summary). Plus about an hour to spread (LA-7 rate). £150 = bag about £125 + one hour. |
| LA-7 | https://www.hamuch.com/cost/plant-shrubs (search summary) — gardener planting shrubs about £25/h; a table line "selection of 6 shrubs £60" (about £10 each). https://housedesigner.com/garden-planting-cost-uk/ — planting labour £25–£50/h, 2026. Shrub labour £15 = about 30 min at £25–£30/h; flower £5 = about 10 min. |
| LA-8 | https://housedesigner.com/garden-planting-cost-uk/ (2026) — shrubs in 2–5 litre pots £10–£25; perennials 2 litre £8–£15, 9 cm £3–£5; young trees £30–£100. https://www.myjobquote.co.uk/costs/planting-a-tree (Oct 2026) — container-grown small to medium tree £60–£250. |
| LA-9 | https://www.myjobquote.co.uk/costs/planting-a-tree (updated 12/10/26) — labour: small tree £20–£40, medium tree £40–£80; planted with tree: large garden tree (4–6 m) £300–£600. |
| TC-1 | Checkatrade tree removal/pruning guide (search summary, 2026) — pruning small £250–£360, medium £420–£600, large £750–£1,080. https://housekeep.com/cost-guide/gardener/tree-surgery/ — pruning £150–£300 outside London, small-tree job average £275, inc VAT, March 2026. |
| TC-2 | Housekeep tree surgery (as TC-1) — small tree removal £200–£500, medium £400–£800 (average £700), inc VAT. Checkatrade (search summary) — tree up to 25 ft (about 8 m) £240–£340. |
| TC-3 | https://www.bookabuilderuk.com/blog/tree-surgeon-costs (5 Aug 2026) — removal 10–20 m £800–£1,800, over 20 m £1,500–£3,000+; minimum charge typically £150–£300. Checkatrade (search summary) — tree up to 50 ft £1,190–£1,720. |
| TC-4 | https://www.trade2base.com/blog/stump-grinding-costs-uk (14 Jun 2026) — under 30 cm £60–£120, 30–60 cm £100–£200, 60 cm+ £200–£400+; minimum call-out £80–£150; day rate £300–£600; removing grindings and backfilling £40–£150+ per stump. VAT not stated (taken as the customer price). |

### handyman-uk.ts

| template | price line | £ value | source key | source | note |
|---|---|---|---|---|---|
| Handyman by the Hour | hh_labor (per hour) | 40 | HM-1 | see key | between the £30 average and Housekeep's £40–£75 inc VAT |
| Handyman by the Hour | minimumCharge | 80 | HM-1 | see key | two-hour minimum kept from US (2 x £40) |
| Handyman by the Hour | siteVisit.estimateAbove | 650 | derived | about 2x a full 8-hour day at £40 (£320) | rounded |
| Odd Jobs | sj_tv | 80 | HM-3 | £60–£120 / £60–£80 | mid |
| Odd Jobs | sj_light | 65 | HM-4 | ~£65 average | |
| Odd Jobs | sj_door | 100 | HM-5 | average £105 | rounded down |
| Odd Jobs | sj_hang | 45 | HM-3 | £40–£80 | lower-middle, simple item |
| Odd Jobs | sj_assembly | 75 | HM-3 | £40–£120, example £90 | |
| Odd Jobs | sj_reseal | 85 | HM-6 | £50–£100, average £85 | |
| Odd Jobs | minimumCharge | 60 | HM-2 | minimum call-out £40–£60 | |
| Odd Jobs | siteVisit.estimateAbove | 650 | derived | as above | |

### landscaping-uk.ts

| template | price line | £ value | source key | source | note |
|---|---|---|---|---|---|
| Grass Cutting Plan | lm_small | 25 | LA-1 | £20–£35 / £15–£25 | |
| Grass Cutting Plan | lm_medium | 35 | LA-1 | £30–£55 / £20–£40 | |
| Grass Cutting Plan | lm_large | 55 | LA-1 | £55–£90 / £35–£70 | |
| Grass Cutting Plan | lm_two_weeks | 20% | — | percentage, kept from US | not money; owner to check |
| Grass Cutting Plan | add-on Hedge and shrub trimming | 120 | LA-5 | typical £120 | |
| Grass Cutting Plan | add-on Lawn feed and weed treatment | 50 | LA-2 | £30–£70 / £45–£90 | |
| Grass Cutting Plan | siteVisit.estimateAbove | 450 | derived | about 2x the largest visit with both extras (55+120+50 = 225) | |
| Garden Clearance | yc_small | 180 | LA-3 | £150–£300 | lower-middle (light clearance; heavy adds 40%) |
| Garden Clearance | yc_medium | 350 | LA-3 | £300–£600 | |
| Garden Clearance | yc_large | 600 | LA-3 | £600–£2,000+ | bottom of the range: the heavy +40% (kept from US) covers overgrown gardens |
| Garden Clearance | yc_heavy | 40% | — | percentage, kept from US | not money |
| Garden Clearance | yc_haul_away (green waste removal) | 80 | LA-4 | £60–£100 small load / £60–£150 van load | |
| Garden Clearance | minimumCharge | 180 | LA-3 | the smallest garden | |
| Garden Clearance | siteVisit.estimateAbove | 1800 | derived | about 2x the largest heavy clearance with removal (600 x 1.4 + 80 = 920) | |
| Garden Planting | pl_shrub_planting | 15 | LA-7 | ~£25/h, ~30 min; "6 shrubs £60" | |
| Garden Planting | pl_shrub_supply | 20 | LA-8 | 2–5 litre £10–£25 | |
| Garden Planting | pl_tree_planting | 60 | LA-9 | small £20–£40, medium £40–£80 labour | trees up to 2.5 m, staked |
| Garden Planting | pl_tree_supply | 100 | LA-8 | young tree £30–£100; container small-medium £60–£250 | |
| Garden Planting | pl_flower_planting | 5 | LA-7 | ~10 min at £25/h | |
| Garden Planting | pl_flower_supply | 10 | LA-8 | 2 litre perennial £8–£15 | |
| Garden Planting | add-on Bark mulch, one bulk bag | 150 | LA-6 | bag £121–£165 + an hour spreading | covers about 10 m² |
| Garden Planting | minimumCharge | 75 | LA-7 | about 3 h at £25/h | |
| Garden Planting | siteVisit.estimateAbove | 1200 | derived | about 2x a large garden tree supplied and planted (£300–£600, LA-9) | |

### tree-care-uk.ts

| template | price line | £ value | source key | source | note |
|---|---|---|---|---|---|
| Tree Pruning | tt_small | 250 | TC-1 | £250–£360; avg £275 | |
| Tree Pruning | tt_medium | 450 | TC-1 | £420–£600 | |
| Tree Pruning | tt_large | 800 | TC-1 | £750–£1,080 | |
| Tree Pruning | tt_hazard | 25% | — | percentage, kept from US | not money |
| Tree Pruning | minimumCharge | 200 | TC-3 | minimum £150–£300 | |
| Tree Pruning | siteVisit.estimateAbove | 1600 | derived | about 2x large pruning (TC-1) | |
| Tree Felling | tr_small | 350 | TC-2 | £200–£500; Checkatrade £240–£340 | |
| Tree Felling | tr_medium | 750 | TC-2 | £400–£800, avg £700 | |
| Tree Felling | tr_large | 1500 | TC-3 | £800–£1,800 (10–20 m), £1,500+ (20 m+) | 15–23 m band |
| Tree Felling | tr_hazard | 25% | — | percentage, kept from US | |
| Tree Felling | tr_wood_left | -10% | — | percentage, kept from US | see "test result" |
| Tree Felling | minimumCharge | 350 | TC-2 | one small tree | |
| Tree Felling | siteVisit.estimateAbove | 3000 | derived | about 2x large felling (TC-3) | |
| Stump Grinding | sg_small | 90 | TC-4 | under 30 cm £60–£120 | |
| Stump Grinding | sg_medium | 150 | TC-4 | 30–60 cm £100–£200 | |
| Stump Grinding | sg_large | 300 | TC-4 | 60 cm+ £200–£400+ | |
| Stump Grinding | sg_haul | 60 | TC-4 | grindings removed £40–£150+ per stump | one charge per job, as US; lower end because the haul is a single load |
| Stump Grinding | minimumCharge | 100 | TC-4 | minimum call-out £80–£150 | |
| Stump Grinding | siteVisit.estimateAbove | 1000 | derived | about 2x a day rate (£300–£600, TC-4) | |

### Ids renamed, and why
- handyman: step `sj_fixture` / field `sj_fixture_count` -> `sj_light` / `sj_light_count` ("light fixture" is US; UK says light fitting; ceiling fans dropped as rare in UK homes).
- handyman: step `sj_caulk` / field `sj_caulk_count` -> `sj_reseal` / `sj_reseal_count` ("caulk" is the US word; UK reseals with silicone).
- landscaping: addon id `addon_fertilizer` -> `addon_lawn_feed` (US spelling and US name; UK says lawn feed / feed and weed).
- Kept on purpose: `hh_labor` (id only; the shown name is "Handyman labour"), `yc_*` prefix (yard cleanup; only an id, the names say garden clearance), `lm_*`, `tt_*`, `tr_*`, `sg_*`, `pl_*`.

### Wording choices, and what the owner should look at
- Service names: "Handyman by the Hour", "Odd Jobs" (US "Small Jobs"), "Grass Cutting Plan", "Garden Clearance", "Garden Planting" (US "Planting", renamed to stay unique and clearer), "Tree Pruning", "Tree Felling" (US "Tree Removal"), "Stump Grinding". Pack names "Handyman (UK)", "Gardening and landscaping (UK)", "Tree surgery (UK)".
- Garden sizes in m²: Small up to 50, Medium 50–150, Large 150–400 (the BestBuilders bands; UK gardens are much smaller than the US 5,000–20,000 sq ft bands). Help text uses a tennis court (about 260 m²).
- Tree heights in metres: under 8 m, 8–15 m, 15–23 m (the US 25/50/75 ft bands converted, still judged against a two-storey house). Stumps: under 30 cm, 30–60 cm, over 60 cm (the UK trade's own bands, TC-4; the US bands were 12/24 inches, about 30/60 cm).
- UK specifics added in place of US ones: Tree Preservation Order / conservation area consent (US "permits where the city requires one"); "the network operator" for overhead lines (US "the utility"); no 811 equivalent, so the stump assumption asks the customer to tell of buried pipes or cables; grinder gate 75 cm (US 36 in); stump ground about 15 cm below ground (US 6 in); mower side gate 90 cm; green waste goes to the council garden-waste bin or the tip (US "the city collects it").
- Handyman: "registered electrician or Gas Safe engineer, or building control sign-off" in place of "licensed ... or a permit"; light fitting swap assumes like-for-like on the same circuit (non-notifiable under Part P). Ladder work "above the ground floor" (US "one story").
- Percentages (every-two-weeks 20%, heavy clearance 40%, hazard 25%, wood left -10%) kept from the US file: not money, no UK source. Owner may want to check them.
- Garden clearance large £600 is the bottom of a wide band (£600–£2,000+); the heavy +40% and the site-visit threshold cover bigger jobs.
