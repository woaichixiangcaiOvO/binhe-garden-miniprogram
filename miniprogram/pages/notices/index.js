const ui = require('../../lib/ui')

Page({
  data: { large: false, office: false, notices: [] },
  onShow() {
    const demo = ui.store.read()
    this.setData({ large: demo.large, office: demo.actor === 'office', notices: demo.notices })
  },
  publish() { if (this.data.office) ui.form('notice') },
  photo(event) { const { photos, src } = event.currentTarget.dataset; ui.preview(photos, src) }
})
