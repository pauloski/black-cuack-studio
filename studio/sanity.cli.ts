import {defineCliConfig} from 'sanity/cli'

export default defineCliConfig({
  api: {
    projectId: 'r4go6kkb',
    dataset: 'production'
  },
  /** Subdominio del Studio hospedado → https://blackquack.sanity.studio */
  studioHost: 'blackquack',
  deployment: {
    appId: 'q6xmmdbnwdllbk0otapa9a44',
    /**
     * Enable auto-updates for studios.
     * Learn more at https://www.sanity.io/docs/studio/latest-version-of-sanity#k47faf43faf56
     */
    autoUpdates: true,
  },
})
