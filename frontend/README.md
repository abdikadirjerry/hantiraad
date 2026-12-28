# HantiRaad Frontend

The frontend application for HantiRaad, a full-stack real estate marketplace built with React and Tailwind CSS.

The application provides interfaces for property discovery, user authentication, agent property management, customer inquiries, and administrator operations.

## Technology Stack

- React
- Leaflet and React Leaflet for interactive property maps
- OpenStreetMap standard raster tiles
- JavaScript
- Tailwind CSS
- Vite
- React Router
- Axios
- Recharts
- Lucide React

## Features

- Responsive user interface.
- Property listing and details pages.
- Agent map picker for optional property coordinates, plus maps and directions on eligible property details pages.
- Property search and filtering.
- User registration and login.
- User profile management.
- Favorites management.
- Customer inquiry management.
- Agent dashboard.
- Administrator dashboard.
- Property approval workflows.
- Somali and English language support.
- Cloudinary-hosted property images.

## Requirements

- Node.js
- npm
- Running HantiRaad backend API.

## Installation

From the project root:

```bash
cd frontend
npm install
```

## Environment Configuration

Create the local environment file:

```bash
cp .env.example .env.local
```

Configure:

```env
VITE_API_URL=http://localhost:5000/api
```

`VITE_API_URL` must point to the backend API.

`VITE_OSM_TILE_URL` is optional. When unset, maps use the standard OpenStreetMap tile URL: `https://tile.openstreetmap.org/{z}/{x}/{y}.png`.

Agents can click the map to place a marker, drag it to adjust the location, load saved coordinates while editing, or clear the coordinates. Property details show a map and a Google Maps Directions link to the saved coordinates when they are valid. Listings without coordinates continue to work without a details map.

Leaflet requests tiles for the visible viewport and relies on the browser's normal HTTP cache and the tile server's cache headers. Browser caching does not guarantee that a revisit will avoid new requests. The application does not prefetch tiles in bulk or support offline tile downloads. See the [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/) for service limitations.

Note: Variables prefixed with `VITE_` are exposed to the browser. Do not store passwords, API secrets, JWT secrets, or other private credentials in frontend environment variables.

## Development

Start the development server:

```bash
npm run dev
```

Vite normally serves the application at:

```text
http://localhost:5173
```

Make sure the backend is running and accessible.

## Available Scripts

| Command           | Description                  |
| ----------------- | ---------------------------- |
| `npm run dev`     | Start the development server |
| `npm run lint`    | Run ESLint                   |
| `npm run build`   | Create a production build    |
| `npm run preview` | Preview the production build |

## Production Build

Run:

```bash
npm run build
```

The production files are generated in:

```text
dist/
```

These files can be deployed to a static hosting provider configured to support React Router's SPA fallback.

## Project Structure

```text
frontend/
│
├── public/
├── src/
│   ├── api/
│   ├── assets/
│   ├── components/
│   ├── context/
│   ├── pages/
│   └── translations/
│
├── .env.example
├── index.html
├── package.json
├── vite.config.js
└── README.md
```

## Backend Integration

The frontend communicates with the Express backend through Axios.

The API base URL is configured using `VITE_API_URL`.

Authentication tokens are attached to API requests through an Axios request interceptor.

## Language Support

The application supports:

- Somali (SO)
- English (EN)

The selected language preference is stored locally in the browser.

## Important Notes

- Start the backend before testing API-dependent frontend features.
- Do not commit `.env.local`.
- Do not expose private credentials.
- Run lint and production build checks before deployment.

---

HantiRaad Frontend — React Application.
