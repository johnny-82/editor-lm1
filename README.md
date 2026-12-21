# Easycode32 → Editor LM1 nel browser

Questo è il reverse engineering del formato `.LM1` ("monofile") di Eidos Easycode32 7.50 (2015),
con un editor web che apre, modifica e salva le stesse etichette.

## Come si usa

Apri `web/index.html` con Chrome, Edge o Firefox (basta il doppio clic, non serve un server), oppure pubblica
il repository su un hosting statico in HTTPS (ad esempio GitHub Pages): l'`index.html` nella radice porta all'editor.
Le etichette e i font restano sul PC: non vengono mai inviati al server.

- **Apri**: scegli o trascina un file `.LM1` o `.LMT`. Le immagini incorporate (bollini CE e simili) si vedono.
- **Modifica**: clicca un oggetto per selezionarlo e trascinalo per spostarlo. Shift+clic aggiunge
  alla selezione, oppure trascina un riquadro di selezione. Con la maniglia arancione
  ridimensioni linee, riquadri e immagini. Le frecce spostano di 0,1 mm (con Shift di 1 mm).
- **Sfumature**: per ogni immagine caricata si sceglie la resa (soglia, diffusione Atkinson o Floyd–Steinberg,
  retino ordinato), il punto 1×1 o 2×2, luminosità, contrasto e compensazione. I colori diventano toni di grigio. Nel file restano
  solo i punti: per ridimensionare bene dopo la riapertura va ricaricata l'immagine originale.
  La compensazione alleggerisce i toni scuri, che in stampa tendono a chiudersi in nero.
  Etichette di prova per la propria stampante: `web/test/prova_sfumature/` per scegliere la resa,
  `web/test/prova_compensazione/` per scegliere la compensazione.
- **Inserisci**: testo, linee, riquadri, immagini (PNG/JPG, convertite in bianco e nero a 12 punti/mm),
  dati automatici (data, scadenza +N giorni) e dati operatore.
- **Più pagine**: con «+ Pagina» l'etichetta diventa Multitesto (fino a 4 pagine, per le stampanti Swing) e si salva
  come `.LMT`. Il passo è comune a tutte le pagine; i dati operatore con lo stesso identificatore pure.
- **Salva**: produce un `.LM1` (o `.LMT`) con checksum valido. Con Chrome/Edge sovrascrive direttamente il file aperto.
- **Altro**: annulla/ripeti illimitati, duplica (Ctrl+D), allineamenti multipli, anteprima con una data
  scelta, valori di prova per i dati operatore, controlli (oggetti fuori area, sequenze non riconosciute),
  sequenze ASCII CSE modificabili a mano, esportazione PNG a 300 dpi e stampa con la stampante di sistema.

Per inviare l'etichetta alla stampante Eidos si usa ancora Easycode32 (o la chiavetta USB):
il file salvato dall'editor è un normale `.LM1`.

## Cosa è stato verificato

- **Lettura e scrittura**: aprendo e risalvando le 4 etichette senza modificarle si ottengono file
  identici byte per byte. KOREA.LM1 fa eccezione: aveva già un checksum sbagliato di 1 e viene corretto.
- **Rendering**: confrontato con Easycode32 originale eseguito sotto wine. Posizioni, dimensioni dei
  caratteri (anche quelli compressi), rotazioni, allineamenti, riquadri e date coincidono al decimo di millimetro.
- **Test** (`web/test/`): round-trip in Node, self-test di modifica+salvataggio+rilettura nel browser e
  test delle interazioni (trascinamento, ridimensionamento, annulla, duplica, selezione a riquadro).

```
node web/test/roundtrip.js web/test      # oppure una cartella con le proprie etichette .LM1
```

## Il formato .LM1

| Offset | Contenuto |
|---|---|
| 0x000 | `^mono2000\r\n0324` (oppure `^mono2008` per le etichette UTF-8) |
| 0x013 | u16 passo di stampa, in 1/8 mm |
| 0x015 | u8 numero di stampe per passata (in un `.LMT` è il numero di pagine) |
| 0x032 | u16 larghezza etichetta, in 1/8 mm |
| 0x034 | u16 lunghezza etichetta, in 1/8 mm |
| 0x03E | u8 orientamento: 0=0°, 1=90°, 2=180°, 3=270° |
| 0x150 | u16 checksum = somma a 16 bit di tutti gli altri byte del file |
| 0x153 | facoltativo: `DATACOD.COD,04402,` + tabella codifiche data (conservata così com'è) |
| … | comandi CSE in ASCII separati da CR LF (Windows-1252 o UTF-8), poi `0x04` |
| … | facoltativo, per ogni logo: `^W4\r\n` + `^k…\r\n` + bitmap 1 bit compressa zlib (`^W4` si ripete davanti a ogni immagine) |

Le coordinate sono in 0,1 mm, con l'origine al centro dell'etichetta e la Y verso l'alto.

| Comando | Significato |
|---|---|
| `^H` | inizio oggetto |
| `^L1/2/3` | allineamento sinistra / centro / destra |
| `^O1..4` | rotazione 0 / 90 / 180 / 270° in senso orario |
| `^Pxxxxxyyyyy` | posizione (5 caratteri con segno: `00167`, `-0204`) = angolo alto-sinistro della riga |
| `^Sn` | stile: n = 1 + grassetto + 2·corsivo + 4·sottolineato (sottolineato solo con font di sistema) |
| `^Faaaaahhhr` | `aaaaa` attributi: 2ª cifra 1 = narrow (−30%), 4 = font utente della stampante, 5 = font di sistema (per 4 e 5 il testo è `Nome,testo`); 5ª cifra = compressione in decine di % (larghezza = 1 − 0,3·narrow − 0,1·compressione). `hhh` = altezza in 0,1 mm (Arial Eidos: altezza delle maiuscole; font di sistema: corpo = altezza / 0,76). `r` = 1 negativo. Poi il testo, che può continuare sulle righe seguenti. `^f` minuscolo = testo UTF-8 |
| `^E x y wwww hhhh r percorso ^E` | immagine (angolo alto-sinistro, dimensioni, 1 = negativo) |
| `^Q x1 y1 x2 y2 ss` | linea, o riquadro se x e y differiscono entrambi; lo spessore `ss` cresce verso sinistra e verso l'alto |
| `^B tt hhh ffffff dati` | codice a barre, vedi sotto. `^P` = angolo in basso a sinistra delle barre |
| `^v0` | verifica del barcode dopo la stampa |
| `^W` + `^Ufile.ttf,Nome-Stile;…` | tabella dei font utente (TTF caricati sulla stampante); il nome è Famiglia-Stile dalla tabella `name` del TTF |
| `^/stampe,passo,…` | numero di stampe e passo (0,1 mm) |
| `^k px,py,bw,bh,ppmX,ppmY,len,srcW,srcH,NOME,1,0` | bitmap a 12 punti/mm nel verso di stampa; px,py = posizione in punti. Con NOME vuoto è il testo di un font di sistema già disegnato (uno per testo, nell'ordine): la stampante stampa quella |

Etichette a più pagine (`.LMT`, Multitesto): un file LM1 completo per pagina, ciascuno seguito da `0D 0A 04`. Il byte 0x15
di ogni pagina è il numero di pagine e il checksum della prima copre l'intero file. Quel byte da solo non basta a
riconoscere un `.LMT`: in un `.LM1` normale può valere 4 perché la stampante fa 4 stampe per passata.

Codici a barre (verificati con Easycode32 su `barcode.lm1`):

| `tt` | Tipo | Dati |
|---|---|---|
| `04` | EAN-13 (`08` = numero interno) | 12 cifre, il controllo lo calcola la stampante |
| `05` | EAN-8 | 7 cifre |
| `19` | UPC-A | 11 cifre |
| `18` | EAN-128 / GS1-128 | AI tra parentesi, es. `(01)…(10)…` |
| `22` | Code 128C | cifre |
| `02` | Code 39 | |
| `01` | Interleaved 2/5 | |
| `20` | ITF-14 | 13 cifre |

`hhh` = altezza delle barre in 0,1 mm. `ffffff`: la 2ª cifra è l'ingrandimento (modulo = N/8 mm), la 5ª il
checksum aggiuntivo (Code 39 / I2/5), la 6ª il testo leggibile (0 no, 1 normale, 2 stretto, 4 basso).
Le altre cifre vengono conservate. QR, DataMatrix e PDF417 usano parametri diversi: restano grezzi.

Dati automatici dentro il testo:

| Codice | Significato |
|---|---|
| `\|#02` | separatore (`/`, impostabile in Easycode) |
| `\|#03` | data completa GG/MM/AA |
| `\|#06` `\|#07` `\|#08` | giorno, mese, anno (2 cifre) |
| `\|#60` `\|#61` `\|#62` | giorno, mese, anno di scadenza |
| `\|#69NNNN` | la scadenza è a NNNN giorni (es. `\|#690540` = 540 giorni) |
| `\|*#LLoNNdescrizione\` | dato operatore: `LL` lunghezza, `o` opzioni, `NN` identificatore (lo stesso `NN` in più testi è lo stesso dato) |
| `\|*LLodescrizione\` | dato operatore, forma vecchia senza identificatore |

Opzioni dei dati operatore (cifra esadecimale, somma di): 1 = solo numeri, 2 = lunghezza obbligatoria, 8 = dato
obbligatorio; `C` = da penna ottica, `F` = da calcolatore. Il `\` finale serve solo se sulla riga segue altro.

Ad esempio `|#06|#02|#07|#0220|#08` dà `20/11/2026`: il "20" dopo `|#02` è testo fisso.

## Font

- **Arial Eidos** (interno alla stampante): dati automatici dinamici.
- **Font utente della stampante**: un file TTF caricato sulla stampante (in Easycode: Options → Advanced →
  User Fonts management, attivo solo in modalità modifica, poi Transfer o Copy su chiavetta; il TTF viene
  inviato così com'è). La stampante disegna il testo da sola, quindi i dati automatici restano dinamici.
  Nell'editor si carica lo stesso .ttf una volta (sezione "Font caricati" → "+ Aggiungi .ttf…"); resta
  memorizzato nel browser. Un font caricato si può usare anche come font di sistema senza installarlo; un testo con font di
  sistema si trasforma in font utente con "→ Rendi font utente della stampante".
  Nome file max 8 caratteri e memoria font della stampante di circa 470 KB (help di Easycode): l'editor
  accorcia il nome da solo e avvisa se i font sono troppo pesanti. "Su chiavetta…" copia etichetta e font
  insieme; il font va poi caricato nella memoria della stampante dal suo menu (una volta sola).
  Dimensione: stessa regola di Arial Eidos.
- **Font di sistema**: Easycode allega al .LM1 il testo già disegnato come bitmap; i dati automatici restano
  fissi al momento del salvataggio.

## Limiti noti

- Immagini e Easycode32: il programma cerca i file delle immagini (anche se la bitmap è già nel `.LM1`) nella sua cartella
  di lavoro, es. `C:\TH-LAB`. Se mancano propone di ricrearli o segnala un errore: non salvare l'etichetta in quel caso.

- Font di sistema: la bitmap generata dal browser differisce di 2–3 punti (≈0,2 mm) da quella di Easycode, e i dati
  automatici dentro un testo con font di sistema restano fissi al valore del momento del salvataggio (come nell'originale).

- Codici a barre 2D (QR, DataMatrix, PDF417, MaxiCode) e alcuni lineari rari (Paraf, HIBC, IATA…) non sono
  gestiti: si vedono come segnaposto e si salvano invariati. EAN-13 con "Reverse" non è stato verificato.
- Il significato degli altri codici `|#xx` (ora, settimana, turni, SSCC…) non è decodificato. I codici sconosciuti vengono conservati e segnalati nei Controlli.
- La tabella `DATACOD.COD` (codifiche personalizzate di date e turni) viene conservata ma non applicata
  all'anteprima.
- Le aree in negativo e le altre sequenze non riconosciute restano "grezze": si salvano invariate.

## Cartelle

- `web/`: l'editor (HTML, CSS e JavaScript senza dipendenze esterne)
- `web/test/`: test e etichette di esempio create con Easycode32 (i font DejaVu sono liberi)

Easycode32, il suo help e le etichette reali usate per il reverse engineering non sono inclusi.

## Licenza

MIT (vedi `LICENSE`). I font DejaVu in `web/test/` hanno la loro licenza (`web/test/DejaVu-LICENSE.txt`). Easycode32 ed Eidos sono marchi dei rispettivi proprietari; questo progetto non è affiliato a Eidos.
