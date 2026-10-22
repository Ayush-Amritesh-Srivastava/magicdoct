# MagicDoct Deployment Guide

## Prerequisites

- Node.js ≥ 20 and npm installed
- Git installed
- GitHub account
- Vercel account

---

## Step 1: Create a new GitHub repository

Go to [github.com/new](https://github.com/new) and create a new repository:

- **Repository name**: `magicdoct`
- **Description**: MagicDoct AI health assessment application
- **Checkboxes** (UNCHECK all):
  - Add a README (we have existing code)
  - Add .gitignore (we have our own)
  - Add a license
- Click "Create repository"

---

## Step 2: Push the project to GitHub

Open PowerShell or CMD **as Administrator** (or regular user) and run:

```powershell
# 1. Change to the project directory
cd C:\Users\ayush\Desktop\MagicDoct

# 2. Initialize git (if not already)
git init

# 3. Add all project files
git add .

# 4. Commit the files
git commit -m "Initial commit: MagicDoct AI health assessment application"

# 5. Add the GitHub remote (replace with your actual repo URL)
#    After creating the repo on GitHub, the URL will be like:
#    https://github.com/YOUR_USERNAME/magicdoct.git
git remote add origin https://github.com/Ayush-Amritesh-Srivastava/magicdoct.git

# 6. Rename branch to main (if needed)
git branch -M main

# 7. Push to GitHub
git push -u origin main
```

**Note**: If the `git remote add` fails because the remote already exists, first remove it:
```powershell
git remote remove origin
git remote add origin https://github.com/Ayush-Amritesh-Srivastava/magicdoct.git
```

---

## Step 3: Deploy to Vercel

### 3a. Login to Vercel

```powershell
npx vercel login
```
Follow the prompts to authenticate with your Vercel account.

### 3b. Deploy the frontend to Vercel

```powershell
# Deploy the current directory to Vercel
npx vercel --prod
```

### 3c. Set Environment Variables

After the initial deploy, you'll need to set the following environment variables in the Vercel dashboard:

1. Go to your Vercel project → **Settings → Environment Variables**
2. Add the following variables:

| Variable | Value | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | Your Supabase project URL | From Supabase Dashboard → Settings → API |
| `VITE_SUPABASE_ANON_KEY` | Your Supabase anon key | From Supabase Dashboard → Settings → API |
| `VITE_API_BASE_URL` | Your backend URL (e.g., `https://magicdoct.vercel.app`) | Or your Render backend URL |
| `VITE_GEOAPIFY_KEY` | *(optional)* Your Geoapify Places key | Free tier (3,000 searches/day, no card): myprojects.geoapify.com → API Keys. Nearby care uses the public Overpass API when unset |
| `GROQ_API_KEY` | Your Groq API key | From console.groq.com/keys |

### 3d. Redeploy after setting env vars

```powershell
npx vercel --prod
# Or redeploy with env vars:
npx vercel --prod -e VITE_SUPABASE_URL -e VITE_SUPABASE_ANON_KEY -e VITE_API_BASE_URL -e GROQ_API_KEY
```

---

## Project Structure Notes

- **Frontend**: React 19 + Vite + TypeScript (in `src/`)
- **Backend**: Node + Express + TypeScript (in `server/`)
- **Build**: `npm run build` (runs `tsc -b && vite build`)
- **Development**: `npm run dev` (starts both backend and frontend)
- **Proxy**: Vite proxies `/api` calls to `http://localhost:3001` (configured in `vite.config.ts`)

---

## Backend Deployment (Render)

The project also has a `render.yaml` configuration for deploying the backend to Render. If you want to deploy the backend there too:

1. Connect your GitHub repo to Render
2. Create a new Web Service
3. Use the `render.yaml` file for configuration
4. Set the same environment variables as above

---

## Environment Variables Summary

### Frontend (.env.example variables):
- `VITE_SUPABASE_URL` - Supabase project URL
- `VITE_SUPABASE_ANON_KEY` - Supabase anon key
- `VITE_API_BASE_URL` - Backend API base URL

### Backend (.env variables):
- `SUPABASE_URL` - Supabase project URL
- `SUPABASE_SERVICE_ROLE_KEY` - Supabase service role key (keep secret!)
- `GROQ_API_KEY` - Groq API key (keep secret!)
- `CLEANUP_SECRET` - Secret for cleanup endpoint
- `SERVER_PORT` - Port for backend server
- `AI_TIMEOUT_MS` - AI request timeout
- And others...

**Never commit `.env` to git** - it's already in `.gitignore`.