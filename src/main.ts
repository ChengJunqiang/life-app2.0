import { createApp } from 'vue';
import App from './App.vue';
import './style.css';

if (import.meta.env.MODE === 'prod') {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#eff6f1');
}

createApp(App).mount('#app');
