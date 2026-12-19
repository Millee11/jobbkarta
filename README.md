# Jobbkartan

Webbapp som skannar Arbetsförmedlingens platsbank (JobTech JobSearch API, öppet och utan nyckel)
och visar på en Sverigekarta hur många annonser som finns i varje kommun.

## Starta
    python3 -m http.server 8000
Öppna sedan http://localhost:8000

## Funktioner
- Skannar alla 290 kommuner och färglägger kartan efter antal annonser
- Filtrera på fritext och yrkesområde, tryck "Skanna" för att räkna om
- Klicka på en kommun: annonserna visas som klustrade nålar på exakta arbetsplatser,
  uppdelat per ort, med länkar till Platsbanken

Kommungränser: data/kommuner.geojson (okfse/sweden-geojson).
