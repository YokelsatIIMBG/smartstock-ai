# SmartStock AI: application

Prototype for the DTET group project. **All data is simulated.**

```powershell
npm install
npm run dev      # http://127.0.0.1:5180
npm test         # 40 tests (engine + API)
npm run build; npm start   # production build
```

- `src/engine/`: forecast, production plan, reorder, alerts, KPIs, insights, classifier (pure TypeScript, no I/O)
- `src/server/`: Express API, JSON file store, audit log
- `src/client/`: React UI (9 screens)
- `src/shared/`: types, Zod schemas, permissions, CSV and date helpers
- `src/data/`: simulated data generator and CSV exporter (`npm run seed`)

Guides: `../documentation/install_guide.md`, `user_guide.md`, `testing_report.md`. Design: `../research/stage6_solution_design.md`.
