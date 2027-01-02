# Collecting a simulated card

Open Metal card under Limits. Order for collection. Once the order reaches Ready to collect, give the collection reference to the local maker.

The printer is a separate terminal on the machine running the local test issuer. In the same checkout and stack slot run `APP_ENV=test node tooling/scripts/collect-card.mjs`. Type the reference when asked. No delivery address or real printer is involved. The terminal represents the physical card. Keep the print in the owner's hands and press Enter to dismiss it. Nothing goes into a chat, log or support reply.

Back in Metal card, choose I have the code, enter the print and activate. Only then can the metal card pay at Corner Cafe. A closed or replaced card never activates its replacement.
