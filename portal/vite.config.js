import {defineConfig, loadEnv} from 'vite'

export default defineConfig(({mode}) => {
  const env=loadEnv(mode,process.cwd(),'VITE_')
  if(env.VITE_SUPABASE_PUBLISHABLE_KEY && !env.VITE_SUPABASE_PUBLISHABLE_KEY.startsWith('sb_publishable_')){
    throw new Error('Use a Supabase publishable key only.')
  }
  if(process.env.NETLIFY && (!env.VITE_SUPABASE_PUBLISHABLE_KEY || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(env.VITE_SUPABASE_URL||''))){
    throw new Error('Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in Netlify before deployment.')
  }
  return {
    plugins: [{
      name: 'portal-startup',
      transformIndexHtml: {
        order: 'pre',
        handler: html => html.replace('./public/startup.js', '/startup.js')
      }
    }]
  }
})
