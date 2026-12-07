# KatsuCurri

Tracciatore di corsa con GPS che gira interamente nel browser.

- Passo attuale (ultimi 30 s), passo medio, distanza e tempo
- Split al chilometro con confronto rispetto al passo target
- Annunci vocali in italiano a ogni km
- Previsione sui 10 km con la formula di Riegel
- Archivio locale delle corse, grafico del passo, export GPX/CSV e backup JSON
- Tema chiaro, scuro o di sistema

## Come si usa

1. Concedi il permesso di posizione quando lo chiede.
2. Tocca **Inizia corsa** e aspetta che il GPS diventi verde (precisione entro 12 m).
3. Tocca **Termina corsa**, aggiungi una nota e salva.

L'app non invia nulla in rete: i dati restano nella memoria del browser del telefono.
Per non perdere l'archivio, esporta il backup JSON ogni tanto da Impostazioni.

## Installazione come app

Serve un'origine HTTPS. Apri `index.html` da un sito (per esempio GitHub Pages)
e dal menu del browser scegli **Aggiungi alla schermata Home**.
