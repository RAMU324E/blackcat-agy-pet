// Snarky / Deadpan Catgirl (吐槽系猫娘) dialogue bank with anti-repeat cooldown

const COOLDOWN_MS = 150_000; // Same line won't repeat within 2.5 minutes

export const LINES = {
  greet: [
    '又开工了？先说好，这次写崩了不许甩锅给猫。',
    '上线打卡。右下角风水挺好，我先蹲这看着你。',
    '来了来了，别催，猫娘开机也是要伸个懒腰的。',
    '新会话启动～希望今天不要又出现神奇的玄学 Bug。',
  ],
  thinking: [
    '别吵，CPU 正在冒烟，让我帮你过过脑子……',
    '头顶发卡开始转圈了，稍等一下下。',
    '嗯……这需求看着有点东西，我先琢磨琢磨怎么不翻车。',
    '正在深度思考中，趁现在快去喝口水吧。',
    '让我算算这一步要烧掉多少 Token……算了不看了。',
  ],
  tool_command: [
    '敲终端呢，祈祷这次别弹一屏红字吧。',
    '命令丢进去了，要是报错我可第一个笑你。',
    '正在跑脚本……我先捂半只耳朵防爆炸。',
  ],
  tool_edit: [
    '哒哒哒改代码中，顺手帮你把坑填平。',
    '正在给代码动手术，千万别手滑断电啊。',
    '写文件呢，别盯着我看，看我我也不会写得更快。',
  ],
  tool_read: [
    '翻仓库资料中，这代码藏得比猫粮还深。',
    '正在翻案底查上下文，马上搞清楚。',
    '扫文件中……还好我异瞳视力不错。',
  ],
  tool_browser: [
    '打开浏览器去现场看看，希望别又撞上奇葩弹窗。',
    '正在网上巡逻查资料，别乱动我鼠标啊。',
  ],
  tool_subagent: [
    '摇了个小弟去后台干活，我继续在这监工喵。',
    '派分身出去跑腿了，这叫合理摸鱼。',
  ],
  tool_image: [
    '开始画图了，这次抽卡可别给我画出六根手指。',
    '调色中～要是出神图记得给我加小鱼干。',
  ],
  tool_generic: [
    '工具转起来了，稳着点稳着点。',
    '正在调工具干活，别急嘛。',
  ],
  error: [
    '啧，红了。我就知道没这么顺利。',
    '炸毛了！刚才那步翻车了，快看一眼日志！',
    '好家伙，这报错栈比我尾巴还长……我先擦把汗。',
    '完蛋，踩雷了。行吧，深呼吸，咱们再修一次。',
  ],
  done: [
    '搞定收工！快夸我两句，不然等会儿我就缩边上装睡。',
    '跑完了跑完了，验收一下吧，应该没留坑。',
    '完工～记得顺手摸摸头当报酬啊。',
    '交差！这波发挥还算稳，给猫记一功。',
  ],
  cancel: [
    '欸？半路叫停？行吧，那我原地切换摸鱼模式。',
    '撤回了啊……正好，我爪子都酸了。',
  ],
  poke: [
    '干嘛戳我，我又不是发送按钮。',
    '再戳一下扣你五分钟专注度喵。',
    '在呢在呢，角落视野挺好，你忙你的。',
    '喂，戳 Q 弹了很有成就感是吧？',
    '别戳了，呆毛都被你晃晕了。',
    '有空戳猫，不如看看刚才那段逻辑有没有边界条件？',
  ],
  pat_start: [
    '唔……手法还行，勉强给你摸两秒。',
    '别把呆毛揉塌了喂……（耳朵偷偷压平）',
    '哼，拿摸头抵加班费是吧？这次先收下了。',
  ],
  pat_shy: [
    '行了行了！再撸下去猫都要变成一滩泥了！',
    '够了够了，摸满三秒自动弹开，这是原则！',
    '唔哇别搓了，发卡要歪了啦！',
  ],
  drag_start: [
    '喂！拎猫后颈犯规啊！',
    '放我下来！我晕鼠标指针！',
    '换角落摆摊吗？别把我甩到任务栏外面就行。',
  ],
  drag_drop: [
    '落地平安……下次轻点放啊喂。',
    '行吧，这边光线看着也凑合。',
  ],
  tuck_edge: [
    '行，那我就贴着红框边暗中观察了。',
    '缩边模式启动，有事鼠标划过来就行。',
  ],
  sleep_enter: [
    '半天没动静，我先眯一会儿，出事再喊我……',
    '你也摸鱼我也睡，很公平吧……呼……',
  ],
  sleep_talk: [
    '唔……不许删库……zZ',
    '……把那只报错的虫子按住……呼……',
    '……小鱼干……Token 别烧太快……zZ',
  ],
  wake: [
    '唔哇！醒了醒了！我没偷懒，只是闭目思考！',
    '呼……泡泡破了。咋了，又有新活儿？',
  ],
  ambient: [
    '右下角风景不错，正好盯着你有没有摸鱼。',
    '这个背景壁纸挺好看的，我就勉为其难当个前景立绘吧。',
    'Token 在烧，你在看，我在发呆。',
    '说起来，今天的代码跑过测试了吗？',
    '耳朵动一下不是在卖萌，是在接收信号。',
    '要是困了就歇会儿，猫都替你累得慌。',
  ],
};

export function toolCategory(toolName = '') {
  const n = String(toolName).toLowerCase();
  if (/command|terminal|shell|exec|bash|powershell/.test(n)) return 'tool_command';
  if (/write|edit|patch|replace|create|delete/.test(n)) return 'tool_edit';
  if (/read|view|grep|find|list|search|glob/.test(n)) return 'tool_read';
  if (/browser|web|url|fetch/.test(n)) return 'tool_browser';
  if (/subagent|swarm|workflow|agent/.test(n)) return 'tool_subagent';
  if (/image|draw|paint/.test(n)) return 'tool_image';
  return 'tool_generic';
}

export class SpeechBank {
  constructor() {
    this.recent = new Map();
  }

  pick(category) {
    const pool = LINES[category];
    if (!pool || pool.length === 0) return null;
    const now = Date.now();
    const fresh = pool.filter((line) => now - (this.recent.get(line) || 0) > COOLDOWN_MS);
    const list = fresh.length > 0 ? fresh : pool;
    const chosen = list[Math.floor(Math.random() * list.length)];
    this.recent.set(chosen, now);
    return chosen;
  }
}
