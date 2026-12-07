const formal = require('./formal')
const categories = [
  { id: 'badminton', name: '羽毛球', image: '/assets/club-badminton.jpg' },
  { id: 'chess', name: '象棋', image: '/assets/club-chess.jpg' },
  { id: 'fitness', name: '健身', image: '/assets/club-fitness.jpg' }
]
function present(row) {
  const category = categories.find(item => item.id === row.category)
  const status = row.organizer ? '我发起的' : row.signedUp ? '已报名' : row.remaining === 0 ? '已满员' : ''
  return { ...row, image: category.image, categoryName: category.name, status }
}

async function browse() {
  const board = await formal.call('activityBoard')
  return { ...board, rows: board.rows.map(present) }
}

module.exports = { categories, browse, present }
