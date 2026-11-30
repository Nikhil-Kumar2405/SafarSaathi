import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/voice/interpret', async (req, res) => {
    try {
      const {
        text,
        language = 'en-IN',
        step = 'home',
        topUpOpen = false,
        topUpStep = 'select',
        origin = '',
        destination = '',
        availableRoutes = [],
      } = req.body ?? {};

      if (!text || typeof text !== 'string') {
        res.status(400).json({ error: 'Missing speech transcript text.' });
        return;
      }

      const ai = getGeminiClient();

      const systemInstruction = `You are SafarSaathi, a friendly voice-first Indian transit booking assistant supporting BOTH Bus and Metro travel.
The user may speak in English, Hindi (Devanagari or Hinglish), Marathi, Bengali, Tamil, Telugu, Gujarati, Kannada, Malayalam, Punjabi, or mixed Indian languages.
Listen carefully to what the user actually said and extract their exact intent without assuming anything they did not say.
Rules:
- Convert any Indian-script place/station names into clean title-case Romanized/English names when extracting origin/destination (e.g. "राजीव चौक" -> "Rajiv Chowk", "नोएडा" -> "Noida", "मुंबई" -> "Mumbai", "पुणे" -> "Pune", "दादर" -> "Dadar").
- Do NOT invent an origin if the user only named a destination — leave origin empty unless they clearly stated a starting point.
- If the user mentions Bus ("bus", "बस", "बसों", "बस दिखाओ") or Metro ("metro", "मेट्रो") or both ("both", "दोनों"), include mode ("bus", "metro", or "both").
- Recognize Yes/Confirm in any Indian language (haan, ha, ji, ho, hoy, aama, avunu, haudu, athe, etc.) as "confirm_yes" ONLY when confirming a route, passenger, payment gate, or top-up gate.
- Recognize No/Cancel in any Indian language (nahi, na, illai, kaadu, illa, etc.) as "confirm_no" or "cancel_flow".
- If the user states origin/destination or where they want to go, return "set_route_locations".
- Keep "spokenReply" brief (1-2 short natural sentences) in the user's requested language (${language}) if you need to reply or ask a follow-up (e.g. asking for missing origin).`;

      const promptPayload = JSON.stringify({
        userTranscript: text,
        preferredLanguage: language,
        currentStep: step,
        topUpOpen,
        topUpStep,
        currentOrigin: origin,
        currentDestination: destination,
        availableRoutes: Array.isArray(availableRoutes)
          ? availableRoutes.map((r: { lineName?: string; mode?: string; fare?: number; durationMinutes?: number }, idx: number) => ({
              index: idx,
              mode: r.mode,
              lineName: r.lineName,
              fare: r.fare,
              durationMinutes: r.durationMinutes,
            }))
          : [],
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: promptPayload,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              type: {
                type: Type.STRING,
                description:
                  'One of: confirm_yes, confirm_no, go_back, cancel_flow, repeat_instruction, change_destination, change_origin, set_route_locations, select_transport, filter_routes, select_route_index, set_passenger, select_payment, open_wallet, open_trips, open_profile, open_book, topup_amount, unknown',
              },
              origin: { type: Type.STRING },
              destination: { type: Type.STRING },
              mode: { type: Type.STRING, description: 'bus, metro, or both' },
              routePreference: { type: Type.STRING, description: 'cheapest or fastest' },
              routeIndex: { type: Type.INTEGER },
              passengerName: { type: Type.STRING },
              passengerCount: { type: Type.INTEGER },
              paymentMethod: { type: Type.STRING, description: 'wallet, upi, card, or netbanking' },
              amount: { type: Type.INTEGER },
              spokenReply: { type: Type.STRING },
            },
            required: ['type'],
          },
        },
      });

      const rawJson = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawJson);
      res.json(parsed);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to interpret voice command.';
      res.status(500).json({ error: message });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SafarSaathi server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
