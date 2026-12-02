const formal = require('./formal')
const categories = [
  { id: 'badminton', name: '羽毛球', image: '/assets/club-badminton.jpg' },
  { id: 'chess', name: '象棋', image: '/assets/club-chess.jpg' },
  { id: 'fitness', name: '健身', image: '/assets/club-fitness.jpg' }
]
function present(row) {
  const category = categories.find(item => item.id === row.category)
  return { ...row, image: category.image, categoryName: category.name }
}

async function browse() {
  return (await formal.call('activities')).map(present)
}

module.exports = { categories, browse, present }
