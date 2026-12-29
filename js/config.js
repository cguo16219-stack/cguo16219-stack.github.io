/* ============================================================
   大富翁 3D · 等距小镇  ——  全局配置数据
   （地名 / 卡牌 / 题库 / 数值规则集中在这里，方便修改）
   ============================================================ */
window.CONFIG = {
  version: 2,

  /* ---------- 经济与规则数值 ---------- */
  startCash: 20000,
  passGoSalary: 2000,
  bailCost: 1000,
  hospitalCost: 1000,          // 菜狗医院救护车费（受伤自动送医）
  researchFee: 500,            // 科研所研发道具卡的研发经费
  maxJailTurns: 3,
  maxLevel: 5,                 // 兼容旧存档字段（现行为 空地 / 旅馆 / 科研所 / 餐馆）
  buildAlterRate: 0.5,         // 改建费 = 建造费 × 50%
  rentGapRate: 0.3,            // 过路费缺口 ≤ 30% 可用 1 次中惩罚抵扣
  mortgageRate: 0.5,           // 抵押价 = 地价 × 50%
  redeemInterest: 0.1,         // 赎回 = 抵押价 × 1.1
  sellHouseRate: 0.5,          // 拆除建筑回收 = 建造费 × 50%
  auctionBaseRate: 0.5,        // 拍卖底价 = 地价 × 50%
  bidSteps: [100, 500],
  exempt: { small: 500, medium: 1500 },
  abandonFine: 2000,           // 放弃惩罚（或耍赖）扣 2000
  rentMultipliers: [0.10, 0.25, 0.55, 1.00, 1.80, 2.80],   // 兼容旧字段；空地过路费使用第 0 档
  playerColors: [
    { id: 'red',    name: '番茄红', hex: '#FF5D5D', dark: '#C93B3B', light: '#FFE3E3' },
    { id: 'blue',   name: '海盐蓝', hex: '#3F8CFF', dark: '#2361C9', light: '#DFEBFF' },
    { id: 'green',  name: '薄荷绿', hex: '#2FBF71', dark: '#1C8F50', light: '#DDF6E8' },
    { id: 'yellow', name: '柠檬黄', hex: '#FFC53D', dark: '#C58E00', light: '#FFF3D1' },
    { id: 'purple', name: '葡萄紫', hex: '#9B6BFF', dark: '#6F43D6', light: '#EDE3FF' },
    { id: 'orange', name: '蜜橘橙', hex: '#FF8A3D', dark: '#CC611A', light: '#FFE8D6' }
  ],

  /* ---------- 三种升级建筑（停到自己的地块才可建造 / 升级，每块地限建 1 种，各 3 级） ---------- */
  buildings: {
    hotel: {
      id: 'hotel', name: '旅馆', short: '旅', color: '#E2563F', soft: '#FFE3DC',
      tollRate: 0.75,
      desc: 'Lv.1~Lv.3，等级越高过路费越高（Lv.1 ×1 / Lv.2 ×1.4 / Lv.3 ×1.8）。他人停留先掷骰：总点数 > 6 只付过路费；≤ 6 除付过路费外还要停 1 回合（下回合休息一次）。自己停留无效果。'
    },
    research: {
      id: 'research', name: '科研所', short: '研', color: '#2389A8', soft: '#DCF1F8',
      tollRate: 0.60,
      desc: 'Lv.1~Lv.3，等级越高过路费越高（Lv.1 ×1 / Lv.2 ×1.4 / Lv.3 ×1.8）。他人停留支付过路费；自己每次停留可支付 500 元研发经费，随机获得 1 张道具卡（保释卡、遥控骰、双倍骰、免租卡、财运卡等）。'
    },
    restaurant: {
      id: 'restaurant', name: '餐馆', short: '餐', color: '#D9862B', soft: '#FFEDD6',
      baseRate: 0.25,
      tiers: [
        { min: 2, max: 4, mult: 1.0, label: '×1.0' },
        { min: 5, max: 7, mult: 1.25, label: '×1.25' },
        { min: 8, max: 9, mult: 1.5, label: '×1.5' },
        { min: 10, max: 12, mult: 1.8, label: '×1.8' }
      ],
      desc: 'Lv.1~Lv.3，等级越高基础餐费越高（Lv.1 ×1 / Lv.2 ×1.4 / Lv.3 ×1.8）。他人停留先掷骰，再按点数总和乘倍率：2~4 点 ×1.0、5~7 点 ×1.25、8~9 点 ×1.5、10~12 点 ×1.8。'
    }
  },
  buildingOrder: ['hotel', 'research', 'restaurant'],
  /* 建筑等级：Lv.1 建造费 ×1；升 Lv.2 追加 ×0.8；升 Lv.3 追加 ×1.2（均以色组建造费为基数） */
  buildMaxLevel: 3,
  buildLevelCostRates: [0, 1.0, 0.8, 1.2],
  buildLevelTollMult: [0, 1.0, 1.4, 1.8],
  buildLevelNames: ['', 'Lv.1', 'Lv.2', 'Lv.3'],

  /* ---------- 道具卡（科研所 / 商店 / 卡牌产出；可多次持有） ---------- */
  itemCards: [
    { id: 'bail',     name: '保释卡', short: '保', color: '#3D7FC9', price: 500,  desc: '入狱时可使用：直接出狱，不用交保释金也不用做惩罚。' },
    { id: 'lucky',    name: '遥控骰', short: '骰', color: '#1E9B8A', price: 700,  desc: '自己掷骰前使用：指定下一次掷骰的总点数（2 ~ 12）。' },
    { id: 'double',   name: '双倍骰', short: '双', color: '#E0812C', price: 700,  desc: '自己掷骰前使用：下一次掷骰的移动步数 ×2。' },
    { id: 'freeRent', name: '免租卡', short: '免', color: '#C75B7A', price: 500,  desc: '停在他人地产需付过路费 / 餐费时弹窗可用：免除本次费用。' },
    { id: 'cash',     name: '财运卡', short: '财', color: '#C29A26', price: 800,  desc: '持有后自动生效：下一次需要强制付款（过路费 / 餐费 / 税金 / 罚款 / 救护车费 / 保释金 / 科研所研发经费等）时自动消耗，本次应付款不再扣除，改为等额加给你；买地、建造、商店等主动消费不触发。' },
    { id: 'bomb',     name: '炸弹卡', short: '炸', color: '#D94B32', price: 1200, desc: '自己掷骰前使用：在当前位置埋下 1 颗地雷；之后第一个停留在此格的任意玩家（包括自己）会被炸伤，由救护车送进「菜狗」医院。' },
    { id: 'taxFree',  name: '免税卡', short: '税', color: '#4D8B55', price: 600,  desc: '自己掷骰前使用：获得免税护盾，下一次缴纳税金 / 罚款时自动全额免除。' },
    { id: 'boost',    name: '顺风卡', short: '风', color: '#3F9FD0', price: 600,  desc: '自己掷骰前使用：下一次掷骰的移动步数额外 +2 步。', bonus: 2 },
    { id: 'swap',     name: '换位卡', short: '换', color: '#8A6BB0', price: 800,  desc: '自己掷骰前使用：选择另一名玩家，与他交换棋子所在位置（不触发落点事件）。' },
    { id: 'medical',  name: '医保卡', short: '医', color: '#2F9E75', price: 300,  desc: '受伤被救护车送进「菜狗」医院时自动使用：免除 1000 元救护车费，但仍需暂停一回合。' }
  ],

  /* ---------- 16 个无文字表情（4×4 图集顺序：行优先，按角色颜色使用不同图集） ---------- */
  emojiList: [
    { id: 0, name: '学习' }, { id: 1, name: '干饭' }, { id: 2, name: '很棒' }, { id: 3, name: '救命' },
    { id: 4, name: '收到' }, { id: 5, name: '累了' }, { id: 6, name: '赢了' }, { id: 7, name: '对不起' },
    { id: 8, name: '委屈' }, { id: 9, name: '哼' },   { id: 10, name: '困了' }, { id: 11, name: '冲呀' },
    { id: 12, name: '你好呀' }, { id: 13, name: '懵了' }, { id: 14, name: '喜欢' }, { id: 15, name: '别烦我' }
  ],
  emojiCooldownMs: 7000,
  emojiBubbleMs: 5000,

  /* ---------- 地产色组（6 组） ---------- */
  groups: {
    brown:     { name: '棕色组', color: '#B07A52', light: '#F4E4D4', houseCost: 300 },
    lightblue: { name: '浅蓝组', color: '#62C3EE', light: '#DDF3FD', houseCost: 400 },
    purple:    { name: '紫色组', color: '#A87FE6', light: '#EEE3FB', houseCost: 500 },
    orange:    { name: '橙色组', color: '#FF9E45', light: '#FFEAD5', houseCost: 600 },
    red:       { name: '红色组', color: '#FF6B6B', light: '#FFE0E0', houseCost: 800 },
    deepblue:  { name: '深蓝组', color: '#3F6FE5', light: '#DCE6FF', houseCost: 1000 }
  },

  /* ---------- 26 座城市（原有 22 座 + 新增 4 座） ---------- */
  cities: [
    { name: '漯河', group: 'brown',     price: 600 },
    { name: '吉安', group: 'brown',     price: 700 },
    { name: '九江', group: 'brown',     price: 800 },
    { name: '无锡', group: 'lightblue', price: 900 },
    { name: '福州', group: 'lightblue', price: 1000 },
    { name: '济南', group: 'lightblue', price: 1100 },
    { name: '厦门', group: 'lightblue', price: 1200 },
    { name: '烟台', group: 'lightblue', price: 1250 },
    { name: '青岛', group: 'purple',    price: 1300 },
    { name: '大连', group: 'purple',    price: 1400 },
    { name: '长沙', group: 'purple',    price: 1500 },
    { name: '郑州', group: 'purple',    price: 1600 },
    { name: '西安', group: 'orange',    price: 1700 },
    { name: '重庆', group: 'orange',    price: 1800 },
    { name: '南京', group: 'orange',    price: 1900 },
    { name: '武汉', group: 'orange',    price: 2000 },
    { name: '苏州', group: 'red',       price: 2100 },
    { name: '天津', group: 'red',       price: 2200 },
    { name: '宁波', group: 'red',       price: 2250 },
    { name: '成都', group: 'red',       price: 2300 },
    { name: '杭州', group: 'red',       price: 2400 },
    { name: '佛山', group: 'deepblue',  price: 2550 },
    { name: '广州', group: 'deepblue',  price: 2600 },
    { name: '深圳', group: 'deepblue',  price: 2700 },
    { name: '北京', group: 'deepblue',  price: 3100 },
    { name: '上海', group: 'deepblue',  price: 3500 }
  ],

  /* ---------- 40 格环形棋盘（12 × 10，顺时针）
     城市刻意打散，不按基础地价顺序排列；起点 / 监狱 / 菜狗医院 / 机会角保持在四个角，
     新增 4 座城市、2 间道具商店、1 个机会格、1 个命运格 ---------- */
  board: [
    { type: 'start',    label: '起点' },                    // 0  （左上角）
    { type: 'property', city: '上海' },                     // 1
    { type: 'fate' },                                       // 2
    { type: 'property', city: '吉安' },                     // 3
    { type: 'property', city: '青岛' },                     // 4
    { type: 'shop',     label: '道具商店' },                 // 5  （新增商店）
    { type: 'tax',      name: '所得税', amount: 1500 },      // 6
    { type: 'property', city: '天津' },                     // 7
    { type: 'chance' },                                     // 8
    { type: 'property', city: '九江' },                     // 9  （新城市）
    { type: 'property', city: '福州' },                     // 10
    { type: 'jail',     label: '监狱' },                    // 11 （右上角）
    { type: 'property', city: '北京' },                     // 12
    { type: 'property', city: '大连' },                     // 13
    { type: 'fate' },                                       // 14
    { type: 'property', city: '烟台' },                     // 15 （新城市）
    { type: 'property', city: '武汉' },                     // 16
    { type: 'property', city: '漯河' },                     // 17
    { type: 'property', city: '苏州' },                     // 18
    { type: 'shop',     label: '道具商店' },                 // 19 （新增商店）
    { type: 'hospital', label: '菜狗医院' },                 // 20 （右下角，原免费停车）
    { type: 'property', city: '厦门' },                     // 21
    { type: 'property', city: '西安' },                     // 22
    { type: 'fate' },                                       // 23
    { type: 'property', city: '深圳' },                     // 24
    { type: 'property', city: '济南' },                     // 25
    { type: 'property', city: '宁波' },                     // 26 （新城市）
    { type: 'property', city: '长沙' },                     // 27
    { type: 'property', city: '成都' },                     // 28
    { type: 'chance' },                                     // 29
    { type: 'tax',      name: '奢侈税', amount: 1200 },      // 30
    { type: 'chance' },                                     // 31 （左下角 · 幸运角）
    { type: 'property', city: '无锡' },                     // 32
    { type: 'property', city: '南京' },                     // 33
    { type: 'property', city: '广州' },                     // 34
    { type: 'property', city: '佛山' },                     // 35 （新城市）
    { type: 'property', city: '郑州' },                     // 36
    { type: 'property', city: '杭州' },                     // 37
    { type: 'fate' },                                       // 38
    { type: 'property', city: '重庆' }                      // 39
  ],

  /* ---------- 机会卡 ---------- */
  chanceCards: [
    { id: 'ch1',  text: '股市飘红！你的小生意大赚一笔，获得 1500 元。', effect: { type: 'money', amount: 1500 } },
    { id: 'ch2',  text: '路边捡到钱包，失主请你喝奶茶还给了 500 元答谢费。获得 500 元。', effect: { type: 'money', amount: 500 } },
    { id: 'ch3',  text: '手机屏幕摔碎，维修花掉 600 元。', effect: { type: 'money', amount: -600 } },
    { id: 'ch4',  text: '快递站周年庆抽奖，你中了一箱零食并折现 800 元。获得 800 元。', effect: { type: 'money', amount: 800 } },
    { id: 'ch5',  text: '【小惩罚】参加市集套圈，套中「真心话大冒险」一次！', effect: { type: 'punish', level: 'small' } },
    { id: 'ch6',  text: '【中惩罚】被朋友拉去整蛊综艺当嘉宾，现场接受一次挑战！', effect: { type: 'punish', level: 'medium' } },
    { id: 'ch7',  text: '搭上顺风车，一路畅通——前进 3 格。', effect: { type: 'move', step: 3 } },
    { id: 'ch8',  text: '低头看手机走错了路口——后退 2 格。', effect: { type: 'move', step: -2 } },
    { id: 'ch9',  text: '城市观光车把你逆时针送回起点，不领取工资。', effect: { type: 'moveTo', target: 0, backward: true, salary: false } },
    { id: 'ch10', text: '违规停车被贴条，缴纳罚款 1000 元。', effect: { type: 'money', amount: -1000 } },
    { id: 'ch11', text: '在群里抢到最大红包——每位其他玩家支付你 200 元。', effect: { type: 'collectAll', amount: 200 } },
    { id: 'ch12', text: '说好请客就得请——向每位其他玩家支付 200 元。', effect: { type: 'payAll', amount: 200 } },
    { id: 'ch13', text: '坐错地铁一路坐到终点站——直接进入监狱。', effect: { type: 'jail' } },
    { id: 'ch14', text: '旧书回收小赚 300 元。', effect: { type: 'money', amount: 300 } },
    { id: 'ch15', text: '报名城市公益跑，完赛补贴 700 元。', effect: { type: 'money', amount: 700 } },
    { id: 'ch16', text: '共享单车忘锁被扣调度费 300 元。', effect: { type: 'money', amount: -300 } },
    { id: 'ch17', text: '抄近路穿过小巷——前进 2 格。', effect: { type: 'move', step: 2 } },
    { id: 'ch18', text: '帮邻居照看宠物两天，收到 600 元答谢。', effect: { type: 'money', amount: 600 } },
    { id: 'ch19', text: '骑共享滑板车摔伤了腿——救护车把你送进「菜狗」医院，支付 1000 元并暂停一回合。', effect: { type: 'hospital' } },
    { id: 'ch20', text: '在路边救助了一只受伤的小狗，医院送你 1 张随机道具卡作为感谢。', effect: { type: 'item' } },
    { id: 'ch21', text: '参加创业市集拿到优胜奖金 1200 元。', effect: { type: 'money', amount: 1200 } },
    { id: 'ch22', text: '手机掉进水里，维修花掉 700 元。', effect: { type: 'money', amount: -700 } },
    { id: 'ch23', text: '顺手帮邻居搬家具，收到 400 元红包。', effect: { type: 'money', amount: 400 } },
    { id: 'ch24', text: '商场周年抽奖中了盲盒，打开发现是 1 张道具卡。', effect: { type: 'item' } }
  ],

  /* ---------- 命运卡 ---------- */
  fateCards: [
    { id: 'fa1',  text: '生日红包到账，获得 1000 元。', effect: { type: 'money', amount: 1000 } },
    { id: 'fa2',  text: '刮刮乐中了小奖，获得 2000 元。', effect: { type: 'money', amount: 2000 } },
    { id: 'fa3',  text: '手机流量超支，支付 500 元。', effect: { type: 'money', amount: -500 } },
    { id: 'fa4',  text: '朋友结婚随份子，支付 800 元。', effect: { type: 'money', amount: -800 } },
    { id: 'fa5',  text: '【小惩罚】抽到一支「整蛊签」，来一次真心话或大冒险！', effect: { type: 'punish', level: 'small' } },
    { id: 'fa6',  text: '【中惩罚】被命运点名上台表演，现场接受一次挑战！', effect: { type: 'punish', level: 'medium' } },
    { id: 'fa7',  text: '一路都是绿灯——前进 2 格。', effect: { type: 'move', step: 2 } },
    { id: 'fa8',  text: '错过末班车只好往回走——后退 3 格。', effect: { type: 'move', step: -3 } },
    { id: 'fa9',  text: '想起重要东西没拿，逆时针返回起点重新出发，不领取工资。', effect: { type: 'moveTo', target: 0, backward: true, salary: false } },
    { id: 'fa10', text: '摆摊忘办手续被罚 1200 元。', effect: { type: 'money', amount: -1200 } },
    { id: 'fa11', text: '老同学还了旧账，获得 600 元。', effect: { type: 'money', amount: 600 } },
    { id: 'fa12', text: '忘记报税被请去补办手续——直接进入监狱。', effect: { type: 'jail' } },
    { id: 'fa13', text: '旧相机卖了个好价，获得 900 元。', effect: { type: 'money', amount: 900 } },
    { id: 'fa14', text: '收到一笔志愿者补贴，获得 1200 元。', effect: { type: 'money', amount: 1200 } },
    { id: 'fa15', text: '帮同事修好了电脑，收到 700 元感谢费。', effect: { type: 'money', amount: 700 } },
    { id: 'fa16', text: '网购凑单买多了，花掉 400 元。', effect: { type: 'money', amount: -400 } },
    { id: 'fa17', text: '发现忘带门禁卡，折返回去多走一段——后退 1 格。', effect: { type: 'move', step: -1 } },
    { id: 'fa18', text: '整理房间找到一张旧购物卡，余额 600 元。', effect: { type: 'money', amount: 600 } },
    { id: 'fa19', text: '下楼梯踩空扭伤了脚——救护车把你送进「菜狗」医院，支付 1000 元并暂停一回合。', effect: { type: 'hospital' } },
    { id: 'fa20', text: '今天运气不错，路边活动抽中了 1 张随机道具卡。', effect: { type: 'item' } },
    { id: 'fa21', text: '把闲置物品挂上二手平台卖掉，获得 1000 元。', effect: { type: 'money', amount: 1000 } },
    { id: 'fa22', text: '电动车乱停被拖走，交了 600 元停车费。', effect: { type: 'money', amount: -600 } },
    { id: 'fa23', text: '意外收到一笔退税 900 元。', effect: { type: 'money', amount: 900 } },
    { id: 'fa24', text: '朋友送了你 1 张道具卡，祝你一路顺风。', effect: { type: 'item' } }
  ],

  /* ---------- 真心话大冒险固定题库（不支持自定义） ---------- */
  punishBank: {
    small: {
      truth: [
        '说出最近一件让你社死的小事',
        '手机里最新一张截图是什么内容',
        '最近一次撒谎是因为什么',
        '小时候最蠢的一个愿望是什么',
        '最讨厌的一样食物是什么',
        '你干过最偷懒的一件事是什么',
        '最近一次熬夜是为了什么',
        '说出一个你至今还怕的东西',
        '你觉得自己最大的优点是什么',
        '最近一次哈哈大笑是因为什么'
      ],
      dare: [
        '用夹子音说一句“我要赚大钱啦”',
        '做5个标准深蹲',
        '模仿一种动物的叫声+动作，保持5秒',
        '把眼前任意一样东西顶在头上保持10秒',
        '用左手画一个大富翁小人',
        '连续快速说5遍“红凤凰粉凤凰”',
        '做一个鬼脸保持5秒',
        '用鼻子哼出一首你最熟悉的歌',
        '原地蹦跳10下',
        '对着空气表演一段超市结账的对话'
      ]
    },
    medium: {
      truth: [
        '说出你做过最任性的一件事',
        '最近一次哭是因为什么',
        '你觉得我身上最大的缺点是什么',
        '藏得最深的一个小癖好是什么',
        '如果有超能力，最想做的一件事是什么',
        '说出你偷偷羡慕别人的一件事',
        '你人生目前最骄傲的瞬间是什么',
        '最想拥有但一直没买的东西是什么',
        '说一件你至今没告诉爸妈的事',
        '如果重来一次，你最想改变的一个选择是什么'
      ],
      dare: [
        '给通讯录第3个人发一句“在吗，借点钱”（事后可解释）',
        '唱一整首歌的副歌部分',
        '模仿一个热门表情包的表情保持5秒',
        '原地转10圈然后走直线',
        '用方言念一段大富翁游戏规则',
        '用播音腔播报接下来3个玩家的回合',
        '做10个开合跳',
        '模仿你最熟悉的一个老师说话',
        '用嘴模仿三种不同的交通工具声音',
        '给在场所有人夸一遍，每个人说一个优点'
      ]
    },
    terminal: {
      truth: [
        '说出一个你从来没告诉过别人的秘密',
        '你人生中最后悔的一个决定是什么',
        '你心里最在意的人是谁',
        '说出你一直不好意思承认的一个缺点',
        '如果可以回到过去一年，你最想做什么'
      ],
      dare: [
        '朋友圈发一张今天的丑照，保留10分钟',
        '给最近联系的一个朋友打电话唠嗑3分钟',
        '接下来一局游戏全程用播音腔说话',
        '承包接下来3天的倒垃圾/洗碗（线下同居适用）',
        '赢的人指定一个合理要求，输家必须完成'
      ]
    }
  },

  /* ---------- 规则说明（规则弹窗用） ---------- */
  rules: [
    {
      h: '基础回合',
      p: [
        '按角色创建顺序轮流行动：点击「掷骰子」→ 骰子滚动 → 棋子按点数移动 → 触发落点事件 → 回合结束。',
        '每回合掷一次骰子；每经过或停留在「起点」可领取 2000 元工资。'
      ]
    },
    {
      h: '地产 · 购买与拍卖',
      p: [
        '踩到无主地产可原价购买；放弃购买会立刻开启公开拍卖（若开启「现场惩罚」，还会先触发 1 次小惩罚）。',
        '拍卖底价为地价的 50%，所有未破产玩家轮流加价（每次 +100 / +500 / 自定义），都放弃后出价最高者得。',
        '开启「现场惩罚」时，主动放弃购买以及竞价落败（出过价但没买到）各触发 1 次小惩罚；未开启时只拍卖、不触发惩罚。'
      ]
    },
    {
      h: '地产 · 过路费与建造升级',
      p: [
        '踩到别人的空地只需支付基础过路费（地价的 10%）。首次到达无主地块只能购买地皮，不会弹出建造提示；之后再次「停到自己的地块」时才会弹出可建造提示；每次停留只能对当前这块地建造或升级 1 次，不能给其他自有地块建造。',
        '每块地只能选择 1 种建筑：旅馆 / 科研所 / 餐馆，选定后不能改建，只能继续升级到 Lv.1 → Lv.2 → Lv.3，每个等级都有独立 3D 建模。',
        '建造费按色组为 300~1000 元：建成 Lv.1 支付 100%；升 Lv.2 追加 80%；升 Lv.3 追加 120%。拆除建筑回收已投入建造费的 50%。',
        '三种建筑的收费都随等级递增（Lv.1 ×1 / Lv.2 ×1.4 / Lv.3 ×1.8）。旅馆：过路费 = 地价 × 75% × 等级倍率；他人停留先掷骰——总点数 > 6 只付过路费，≤ 6 除过路费外还要停 1 回合（下回合休息一次）。',
        '科研所：过路费 = 地价 × 60% × 等级倍率；自己每次停留需支付 500 元研发经费，随机获得 1 张道具卡（共 10 种，含炸弹卡、免税卡、顺风卡、换位卡、财运卡、医保卡等）；现金不足或财运卡生效时按对应规则处理。',
        '餐馆：餐费 = 基础餐费（地价 × 25% × 等级倍率）× 骰子倍率：2~4 点 ×1.0、5~7 点 ×1.25、8~9 点 ×1.5、10~12 点 ×1.8。',
        '缺钱时可抵押空地（得地价 50%，抵押期间不收过路费、不能建造）；赎回需支付抵押价 +10% 利息。抵押 / 罚押中的地产不能建造。',
        '开启「现场惩罚」时，支付过路费 / 餐费如果现金缺口 ≤ 应付金额的 30%，可以做 1 次中惩罚抵扣全部欠款。'
      ]
    },
    {
      h: '道具卡（科研所 / 商店 / 卡牌产出）',
      p: [
        '停在自己建造的「科研所」上，每次需支付 500 元研发经费，随机获得 1 张道具卡（现金不足则无法研发）；停在「道具商店」可用现金购买随机展示的 4 种道具卡（每次到访最多买 1 张，且同一玩家上一次买过的那张卡本次不会出售）；部分机会 / 命运卡也会赠送道具卡。轮到自己的掷骰前可点底栏「道具」查看并使用主动道具。',
        '保释卡：入狱时弹窗可选使用，直接出狱，不花保释金，下一回合正常行动。',
        '遥控骰：掷骰前使用，指定下一次掷骰的总点数（2~12），骰子照常滚动后停在你指定的点数上。',
        '双倍骰：掷骰前使用，下一次掷骰的移动步数 ×2。',
        '顺风卡：掷骰前使用，下一次掷骰的移动步数额外 +2 步（可与双倍骰叠加）。',
        '财运卡（售价 800 元）：持有后自动生效；下一次需要强制付款（过路费 / 餐费 / 税金 / 罚款 / 救护车费 / 保释金 / 科研所研发经费等）时自动消耗，本次应付款不再扣除，改为等额加给你。买地、建造、商店购物等主动消费不触发；多次持有则依次触发。',
        '免税卡：掷骰前使用，下一次缴纳税金 / 罚款时自动全额免除。',
        '换位卡：掷骰前使用，选择另一名玩家并与其交换棋子位置（不触发落点事件）。',
        '炸弹卡：掷骰前使用，在当前位置埋下 1 颗地雷；之后第一个停留在此格的任意玩家（包括自己）被炸伤，由救护车送进「菜狗」医院（支付 1000 元并暂停一回合）。',
        '医保卡（售价 300 元）：受伤被送进「菜狗」医院时自动使用，免除 1000 元救护车费，但仍需暂停一回合。',
        '免租卡：停在他人地产需要付过路费 / 餐费时弹窗可选使用，免除本次费用。'
      ]
    },
    {
      h: '菜狗医院 · 道具商店 · 地雷',
      p: [
        '「菜狗医院」（原免费停车）平时经过或停留没有任何效果；只有当玩家受伤（卡牌或地雷）时，救护车会从医院出发把受伤玩家接回医院。',
        '被送进「菜狗医院」的玩家需支付 1000 元救护车费（持有医保卡会自动免除），并暂停一回合；现金不足按正常筹钱 / 破产流程处理。',
        '「道具商店」停在格子上时可购买道具卡；商店每次随机展示 4 种道具卡，每次到访最多购买 1 张；同一玩家上一次买过的道具卡本次不会出现在货架中。',
        '地雷只能由炸弹卡在自己掷骰前埋在当前位置；地雷对任意玩家生效一次，第一个停留在此格的玩家触发后地雷消失。'
      ]
    },
    {
      h: '交易',
      p: [
        '轮到你行动且还没掷骰时，可以发起交易：选择一位对手，双方自由组合「现金 + 地产」，对方接受即生效。',
        '本回合被禁止交易时不能发起或接受交易。'
      ]
    },
    {
      h: '监狱',
      p: [
        '停留（或被卡牌送去）监狱格会进入监狱，并立刻弹出选择。',
        '进入监狱后二选一：① 上交 1000 元保释金（或使用 1 张保释卡）——立即出狱，下一回合正常行动；② 被拘留一回合——下回合暂停一次，再下一回合自动出狱。'
      ]
    },
    {
      h: '真心话大冒险（小 / 中 / 终局）',
      p: [
        '触发惩罚时可二选一：接受现实惩罚（随机抽真心话或大冒险），或支付游戏币豁免（小惩罚 500 元 / 中惩罚 1500 元）。',
        '中惩罚还可以选择「抵押 1 块非全套空地 1 回合」代替豁免（期间不收租、不能建造，下回合自动解除）。',
        '惩罚弹窗点击「放弃」＝ 判定未完成：额外扣 2000 元，且本回合禁止买地、建造、交易。',
        '小惩罚触发：主动放弃购买无主地产 / 拍卖竞价落败 / 抽到带小惩罚的机会卡或命运卡。',
        '中惩罚触发：抽到带中惩罚的机会卡或命运卡 / 过路费缺口 ≤30% 时抵扣。',
        '终局惩罚（不可豁免）：破产出局者各 1 个终极惩罚；限时模式结算后最后一名做 1 个中惩罚 + 1 个小惩罚。',
        '「现场惩罚（真心话大冒险）」默认关闭，可在开新一局前的「设置」或「创建房间」时开启。关闭后：所有小 / 中 / 终局惩罚直接跳过，带现场惩罚的机会卡 / 命运卡不会进入牌堆（只会抽到普通卡牌）。'
      ]
    },
    {
      h: '联机房间 · 表情互动',
      p: [
        '进入界面可选择「单机」「创建房间」「加入房间」：创建房间会生成 6 位数字房间码，好友输入房间码即可加入（最多 6 人）。',
        '同一个房间所有玩家的角色颜色必须互不相同；等待室出现颜色重复时会标红并禁止开始，点击「临时更改我的颜色」换色，全部唯一后才能开始游戏。',
        '其他玩家操作时，界面正上方显示「XX 正在操作…」；其提示与选择界面只读展示（无按钮，顶部提示「等待 XX 操作…」），非操作玩家不能点击操作。右上角实时播报操作记录，可随时打开查看最近 20 条播报历史。',
        '左侧头像右下角的表情按钮可发送互动表情：16 个无文字表情（颜色随角色变化），冷却 7 秒（冷却中按钮变灰并显示倒计时）；点击后气泡显示在发表情玩家棋子右上角（白色气泡，约角色大小的 2.5 倍），所有玩家可见，5 秒后消失。'
      ]
    },
    {
      h: '胜负判定',
      p: [
        '无法支付应付费用时，需要拆除建筑 / 抵押地产筹钱；仍不足以支付则宣告破产。',
        '破产玩家的所有剩余资产移交债主（欠银行则收归银行），退出游戏；最后仅剩 1 名玩家时获胜。',
        '对局中可打开「设置 → 本局操作 → 投降认输」：确认后该玩家立即退出本局，名下现金与地产收归银行，其他玩家继续对局；仅剩 1 名玩家时直接结算。',
        '可选限时模式：时间到后按总资产（现金 + 地产估值 + 建筑价值 − 抵押欠款）排名，最高者获胜。'
      ]
    },
    {
      h: '音频与存档',
      p: [
        '背景音乐、操作音效、骰子 / 脚步 / 金币 / 翻牌等音效均内嵌在页面中，右上角可分别开关并调节音量。',
        '对局会自动保存在当前浏览器本地，关闭页面后重新打开可点「继续上一局」接着玩。'
      ]
    }
  ]
};

/* ============================================================
   派生数据：城市详情 / 棋盘格坐标 / 查找表
   ============================================================ */
(function () {
  const C = window.CONFIG;
  const T = 2.4;                       // 单格尺寸（世界单位）
  const COLS = 12, ROWS = 10;          // 12 × 10 环形网格 = 40 格
  C.BOARD_COLS = COLS;
  C.BOARD_ROWS = ROWS;
  C.TILE_SIZE = T;

  function round10(x) { return Math.round(x / 10) * 10; }

  C.CITY_MAP = {};
  C.GROUP_CITIES = {};
  C.cities.forEach(function (c) {
    const g = C.groups[c.group];
    const rents = C.rentMultipliers.map(function (m) { return Math.max(10, round10(c.price * m)); });
    const B = C.buildings;
    const levelCosts = [0, 0, 0, 0];
    const levelCumCost = [0, 0, 0, 0];
    const sellLevels = [0, 0, 0, 0];
    let cum = 0;
    for (let lv = 1; lv <= C.buildMaxLevel; lv++) {
      levelCosts[lv] = Math.max(10, round10(g.houseCost * C.buildLevelCostRates[lv]));
      cum += levelCosts[lv];
      levelCumCost[lv] = cum;
      sellLevels[lv] = round10(cum * C.sellHouseRate);
    }
    const city = {
      name: c.name, group: c.group, groupName: g.name, groupColor: g.color, groupLight: g.light,
      price: c.price, houseCost: g.houseCost, rents: rents,
      levelCosts: levelCosts,
      levelCumCost: levelCumCost,
      sellLevels: sellLevels,
      tolls: {
        base: rents[0],
        hotel: Math.max(10, round10(c.price * B.hotel.tollRate)),
        research: Math.max(10, round10(c.price * B.research.tollRate)),
        restaurantBase: Math.max(10, round10(c.price * B.restaurant.baseRate))
      },
      mortgage: round10(c.price * C.mortgageRate),
      redeem: round10(c.price * C.mortgageRate * (1 + C.redeemInterest)),
      sellHouse: round10(g.houseCost * C.sellHouseRate)
    };
    C.CITY_MAP[c.name] = city;
    (C.GROUP_CITIES[c.group] = C.GROUP_CITIES[c.group] || []).push(c.name);
  });

  // 棋盘格：解析 city 引用 + 网格坐标 + 世界坐标（12 × 10 环 = 40 格）
  // 四个角：0 起点（左上）、11 监狱（右上）、20 菜狗医院（右下）、31 机会角（左下）
  const N = COLS * ROWS - (COLS - 2) * (ROWS - 2); // 40
  C.BOARD_LEN = N;
  C.CORNER_IDX = [0, COLS - 1, COLS + ROWS - 2, COLS + ROWS - 2 + COLS - 1]; // [0, 11, 20, 31]
  C.BOARD = C.board.map(function (t, i) {
    const item = Object.assign({}, t, { index: i });
    let col, row;
    if (i <= COLS - 1) { col = i; row = 0; }
    else if (i <= COLS + ROWS - 2) { col = COLS - 1; row = i - (COLS - 1); }
    else if (i <= COLS + ROWS - 2 + COLS - 1) { col = (COLS - 1) - (i - (COLS + ROWS - 2)); row = ROWS - 1; }
    else { col = 0; row = (ROWS - 1) - (i - (COLS + ROWS - 2 + COLS - 1)); }
    item.col = col; item.row = row;
    item.x = (col - (COLS - 1) / 2) * T;
    item.z = (row - (ROWS - 1) / 2) * T;
    item.isCorner = C.CORNER_IDX.indexOf(i) >= 0;
    if (t.type === 'property') {
      item.city = C.CITY_MAP[t.city];
      item.name = t.city;
    } else if (t.type === 'start') item.name = '起点';
    else if (t.type === 'jail') item.name = '监狱';
    else if (t.type === 'hospital') item.name = '菜狗医院';
    else if (t.type === 'shop') item.name = '道具商店';
    else if (t.type === 'tax') item.name = t.name;
    else if (t.type === 'chance') item.name = '机会';
    else if (t.type === 'fate') item.name = '命运';
    return item;
  });
  C.HOSPITAL_IDX = Math.max(0, C.BOARD.findIndex(function (t) { return t.type === 'hospital'; }));
  C.SHOP_TILES = [];
  C.BOARD.forEach(function (t) { if (t.type === 'shop') C.SHOP_TILES.push(t.index); });
  C.START_IDX = Math.max(0, C.BOARD.findIndex(function (t) { return t.type === 'start'; }));

  C.ITEM_MAP = {};
  C.itemCards.forEach(function (it) { C.ITEM_MAP[it.id] = it; });
  C.itemById = function (id) { return C.ITEM_MAP[id] || null; };

  C.TILE_OF_CITY = {};
  C.BOARD.forEach(function (t) { if (t.type === 'property') C.TILE_OF_CITY[t.city.name] = t.index; });

  // 属于同一色组的棋盘格索引
  C.GROUP_TILES = {};
  Object.keys(C.GROUP_CITIES).forEach(function (g) {
    C.GROUP_TILES[g] = C.GROUP_CITIES[g].map(function (n) { return C.TILE_OF_CITY[n]; });
  });

  // 餐馆掷骰倍率 / 任意建筑应付费用
  C.restMultFor = function (diceTotal) {
    const tiers = C.buildings.restaurant.tiers;
    for (let i = 0; i < tiers.length; i++) {
      if (diceTotal >= tiers[i].min && diceTotal <= tiers[i].max) return tiers[i].mult;
    }
    return 1;
  };
  // 建筑等级工具
  C.clampLevel = function (level) {
    var lv = parseInt(level, 10);
    if (!isFinite(lv) || lv < 1) lv = 1;
    if (lv > C.buildMaxLevel) lv = C.buildMaxLevel;
    return lv;
  };
  C.levelCost = function (city, lv) {
    if (!city) return 0;
    lv = C.clampLevel(lv);
    return Math.max(10, (city.levelCosts && city.levelCosts[lv]) || round10(city.houseCost * C.buildLevelCostRates[lv]));
  };
  C.buildInvested = function (city, lv) {
    if (!city) return 0;
    lv = C.clampLevel(lv);
    return (city.levelCumCost && city.levelCumCost[lv]) || C.levelCost(city, 1);
  };
  C.sellRefund = function (city, lv) {
    if (!city) return 0;
    lv = C.clampLevel(lv);
    return (city.sellLevels && city.sellLevels[lv]) || round10(C.buildInvested(city, lv) * C.sellHouseRate);
  };
  C.levelMult = function (lv) {
    lv = C.clampLevel(lv);
    return C.buildLevelTollMult[lv] || 1;
  };
  C.levelName = function (lv) {
    lv = C.clampLevel(lv);
    return 'Lv.' + lv;
  };
  C.levelMultSummary = function () {
    var arr = [];
    for (var lv = 1; lv <= C.buildMaxLevel; lv++) arr.push('Lv.' + lv + ' ×' + (C.buildLevelTollMult[lv] || 1));
    return arr.join(' · ');
  };
  C.restTierSummary = function () {
    return C.buildings.restaurant.tiers.map(function (t) { return t.min + '~' + t.max + ' 点 ×' + t.mult; }).join('、');
  };
  C.restMaxMult = function () {
    var m = 1;
    C.buildings.restaurant.tiers.forEach(function (t) { if (t.mult > m) m = t.mult; });
    return m;
  };
  C.tollFor = function (city, build, diceTotal, level) {
    if (!city) return 0;
    if (!build) return city.tolls.base;
    var mult = C.levelMult(level || 1);
    if (build === 'hotel') return Math.max(10, round10(city.tolls.hotel * mult));
    if (build === 'research') return Math.max(10, round10(city.tolls.research * mult));
    if (build === 'restaurant') return Math.max(10, round10(city.tolls.restaurantBase * mult * C.restMultFor(diceTotal || 7)));
    return city.tolls.base;
  };

  // 简单深拷贝（存档 / 重置用）
  C.clone = function (o) { return JSON.parse(JSON.stringify(o)); };
})();