import { Context, Schema, h } from 'koishi'
import type {} from 'koishi-plugin-puppeteer'
import { Page } from 'puppeteer-core'

export const name = 'fortune-wheel'

export const using = ['puppeteer']

export interface Config {
  turntables: Turntable[]
  spinningGifUrl: string
  delay: number
}

interface Turntable {
  name: string
  command: string
  options: string[]
}


export const schema: Schema<Config> = Schema.object({
  turntables: Schema.array(Schema.object({
    name: Schema.string().description('转盘的名称，方便辨认。').required(),
    command: Schema.string().description('触发此转盘的指令（无需加/）。').required(),
    options: Schema.array(String).description('转盘上的选项列表。').required(),
  })).description('自定义转盘列表。').default([

    { 
      name: '今天吃什么', 
      command: '吃饭转盘', 
      options: ['面条', '自己做', '麻辣烫', '肯德基', '麦当劳', '炒饭', '火锅', '烧烤', '日料', '螺蛳粉', '饺子', '黄焖鸡'] 
    },

    {
      name: '周末做什么',
      command: '周末转盘',
      options: ['看电影', '打游戏', '出门逛街', '学习', '睡觉', '大扫除']
    }
  ]),

  spinningGifUrl: Schema.string().description('“转盘正在旋转时”显示的 GIF 图片地址。').default('https://s1.aigei.com/src/img/gif/26/267520cf0a4342cf9a4950e439a84ca0.gif?imageMogr2/auto-orient/thumbnail/!282x282r/gravity/Center/crop/282x282/quality/85/%7CimageView2/2/w/282&e=2051020800&token=P7S2Xpzfz11vAkASLTkfHN7Fw-oOZBecqeJaxypL:asY2pQU8qnC3Nz1UVoWT1TszGY4='),
  delay: Schema.number().min(1).max(10).default(3).description('从发送旋转动画到揭晓结果的延迟（秒）。'),
})


export function apply(ctx: Context, config: Config) {
  
  async function drawTurntableWithCanvas(options: string[], resultIndex: number): Promise<Buffer> {
    let page: Page | undefined;
    try {
      const width = 500, height = 500;
      
      const html = `
        <html>
          <head><style>body { margin: 0; }</style></head>
          <body><canvas id="turntable-canvas" width="${width}" height="${height}"></canvas></body>
        </html>`;

      page = await ctx.puppeteer.page();

      await page.setViewport({ width, height });
      await page.setContent(html, { waitUntil: 'networkidle0' });

      await page.evaluate((options, resultIndex) => {
        const canvas = document.getElementById('turntable-canvas') as HTMLCanvasElement;
        const context = canvas.getContext('2d');
        const width = canvas.width, height = canvas.height;
        const centerX = width / 2, centerY = height / 2;
        const radius = 240;

        context.fillStyle = '#fff';
        context.fillRect(0, 0, width, height);

        const numOptions = options.length;
        const arc = (2 * Math.PI) / numOptions;

        const targetAngle = 1.5 * Math.PI;
        const resultSectorCenterAngle = resultIndex * arc + arc / 2;
        const rotationAngle = targetAngle - resultSectorCenterAngle;
        
        context.save();
        context.translate(centerX, centerY);
        context.rotate(rotationAngle);
        
        const colors = ['#f8bbd0', '#fce4ec'];
        for (let i = 0; i < numOptions; i++) {
          const angle = i * arc;
          const text = options[i];
          const textRadius = radius * 0.65;

          context.beginPath();
          context.moveTo(0, 0);
          context.arc(0, 0, radius, angle, angle + arc);
          context.closePath();
          context.fillStyle = colors[i % 2];
          context.fill();

          context.save();
          context.rotate(angle + arc / 2);
          context.fillStyle = '#333';
          context.font = 'bold 24px sans-serif';
          context.textAlign = 'center';
          context.textBaseline = 'middle';
          context.fillText(text, textRadius, 0);
          context.restore();
        }
        
        context.restore();

        context.beginPath();
        context.arc(centerX, centerY, 35, 0, 2 * Math.PI);
        context.fillStyle = '#fff';
        context.fill();
        context.strokeStyle = '#e91e63';
        context.lineWidth = 4;
        context.stroke();

        const pointerSize = 5;
        context.beginPath();
        context.moveTo(centerX - pointerSize * 5, pointerSize * 2);
        context.lineTo(centerX + pointerSize * 5, pointerSize * 2);
        context.lineTo(centerX, 50);
        context.closePath();
        context.fillStyle = '#f57c00';
        context.fill();
        
        context.beginPath();
        context.arc(centerX, centerY, radius, 0, 2 * Math.PI);
        context.strokeStyle = '#e91e63';
        context.lineWidth = 4;
        context.stroke();

      }, options, resultIndex);
      
      const canvasElement = await page.$('#turntable-canvas');
      if (!canvasElement) throw new Error('无法在 Puppeteer 页面中找到 canvas 元素');

      const buffer = await canvasElement.screenshot({
        type: 'jpeg',
        quality: 95
      });
      return buffer;

    } finally {
      if (page) await page.close();
    }
  }

  config.turntables.forEach(turntable => {
    if (!turntable.command || turntable.options.length === 0) return;

    ctx.command(turntable.command, `启动「${turntable.name}」转盘`)
      .action(async ({ session }) => {
        try {
          let gifBuffer: Buffer;
          try {
            const gifArrayBuffer = await ctx.http.get(config.spinningGifUrl, { responseType: 'arraybuffer' });
            gifBuffer = Buffer.from(gifArrayBuffer);
          } catch (error) {
            ctx.logger('turntable').warn(`旋转 GIF 下载失败: ${error.message}`);
          }

          const initialMessage = [
            h('p', `${turntable.name}，启动！`),
            gifBuffer ? h.image(gifBuffer, 'image/gif') : h('p', '（旋转中...）')
          ];
          await session.send(initialMessage);

          await ctx.sleep(config.delay * 1000);

          const options = turntable.options;
          const resultIndex = Math.floor(Math.random() * options.length);
          const result = options[resultIndex];
          
          const resultImageBuffer = await drawTurntableWithCanvas(options, resultIndex);
          
          const finalMessage = [
            h('p', `结果是... 【${result}】！`),
            h.image(resultImageBuffer, 'image/jpeg')
          ];
          
          await session.send(finalMessage);

        } catch (error) {
          ctx.logger('turntable').error('转盘执行出错 (Canvas):', error);
          return '转盘好像被外星人劫持了...';
        }
      });
  });
}