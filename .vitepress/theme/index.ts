import DefaultTheme from 'vitepress/theme'
import './custom.css'
import SuspendResumeDemo from './components/SuspendResumeDemo.vue'

export default {
  extends: DefaultTheme,
  enhanceApp({ app }) {
    app.component('SuspendResumeDemo', SuspendResumeDemo)
  }
}
