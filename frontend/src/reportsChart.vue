<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as charts from 'echarts/core'
import { BarChart, LineChart, ScatterChart, PieChart } from 'echarts/charts'
import { TooltipComponent, GridComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

charts.use([BarChart, LineChart, ScatterChart, PieChart, GridComponent, TooltipComponent, CanvasRenderer])
const props = defineProps<{ kind: string; values: Record<string, number>; unit: string; dark?: boolean }>()
const emit = defineEmits<{ pick: [key: string] }>()
const host = ref<HTMLDivElement>()
let instance: charts.ECharts | undefined
let observer: ResizeObserver | undefined
let keys: string[] = []
const missing = ref(0)
const unlocated = ref(false)
const short = (val: number) => (Math.abs(val) >= 10000 ? (val / 10000).toFixed(1) + '万' : String(val))
const empty = computed(() => Object.keys(props.values).length === 0)
const coordinates: Record<string, [number, number]> = {
  南京: [118.8, 32.1],
  苏州: [120.6, 31.3],
  无锡: [120.3, 31.5],
  常州: [120, 31.8],
  南通: [120.9, 32],
  扬州: [119.4, 32.4],
  西安: [109, 34.3],
  武汉: [114.3, 30.6],
  杭州: [120.2, 30.3],
  济南: [117, 36.6],
  大连: [121.6, 38.9],
  合肥: [117.3, 31.8],
  厦门: [118.1, 24.5],
  温州: [120.7, 28],
  宁波: [121.6, 29.9],
  深圳: [114, 22.5],
  广州: [113.3, 23.1],
  青岛: [120.4, 36.1],
  成都: [104.1, 30.7],
  贵阳: [106.6, 26.7],
  南昌: [115.9, 28.7],
  南宁: [108.4, 22.8],
  昆明: [102.8, 24.9],
  香港: [114.2, 22.3],
  澳门: [113.5, 22.2],
  台湾: [121, 23.7],
  吉林省: [126, 43],
  内蒙古: [111.7, 40.8],
  黑龙江: [126.6, 45.8],
  北京: [116.4, 39.9],
  上海: [121.5, 31.2],
  天津: [117.2, 39.1],
  重庆: [106.5, 29.6],
  河北: [114.5, 38],
  山西: [112.5, 37.9],
  辽宁: [123.4, 41.8],
  吉林: [125.3, 43.9],
  江苏: [118.8, 32.1],
  浙江: [120.2, 30.3],
  安徽: [117.3, 31.8],
  福建: [119.3, 26.1],
  江西: [115.9, 28.7],
  山东: [117, 36.6],
  河南: [113.6, 34.7],
  湖北: [114.3, 30.6],
  湖南: [112.9, 28.2],
  广东: [113.3, 23.1],
  广西: [108.4, 22.8],
  海南: [110.3, 20],
  四川: [104.1, 30.7],
  贵州: [106.6, 26.7],
  云南: [102.8, 24.9],
  西藏: [91.1, 29.6],
  陕西: [109, 34.3],
  甘肃: [103.8, 36],
  青海: [101.8, 36.6],
  宁夏: [106.2, 38.5],
  新疆: [87.6, 43.8],
}
function plot() {
  if (!host.value || !instance) return
  const quiet = props.dark ? '#a2b1c5' : getComputedStyle(host.value).getPropertyValue('--muted').trim()
  const line = props.dark ? '#29313f' : getComputedStyle(host.value).getPropertyValue('--line').trim()
  const color = props.dark ? '#53dac5' : '#1b9077'
  const palette = [color, '#669ae4', '#edb964', '#968adc', '#59bfd5', '#e98e82', '#a0be68', '#a5acba']
  const tooltip = { trigger: 'item', renderMode: 'richText', confine: true }
  let entries = Object.entries(props.values).sort((a, b) => a[0].localeCompare(b[0]))
  keys = entries.map(([k]) => k)
  missing.value = 0
  unlocated.value = false
  if (props.kind === 'pie') {
    entries = entries
      .filter((e) => e[1] > 0)
      .sort((a, b) => b[1] - a[1])
    const rest = entries.slice(9)
    if (entries.length > 10) entries = [...entries.slice(0, 9), ['其他（合计）', rest.reduce((s, e) => s + e[1], 0)]]
    keys = entries.map(([k], i) => i === 9 && rest.length > 1 ? '' : k)
    instance.setOption(
      {
        tooltip: { ...tooltip, formatter: '{b}\n{c} ' + props.unit + ' · {d}%' },
        color: palette,
        series: [
          {
            type: 'pie',
            radius: ['35%', '66%'],
            label: { formatter: '{b}', width: 75, overflow: 'truncate', color: quiet },
            labelLine: { length: 5, length2: 6 },
            data: entries.map(([name, value]) => ({ name, value })),
          },
        ],
      },
      true,
    )
    return
  }
  if (props.kind === 'map') {
    const points = entries.flatMap(([name, value]) => {
      const match = Object.keys(coordinates).find((key) => name.includes(key))
      if (!match) {
        missing.value += value
        return []
      }
      return [{ name, value: [...coordinates[match], value] }]
    })
    unlocated.value = !points.length && entries.length > 0
    keys = points.map((p) => p.name)
    const max = Math.max(1, ...points.map((p) => p.value[2]))
    const axis = (min: number, max: number) => ({
      type: 'value',
      min,
      max,
      splitNumber: 4,
      axisLabel: { fontSize: 9, color: quiet, formatter: '{value}°' },
      splitLine: { lineStyle: { color: line, type: 'dashed' } },
    })
    instance.setOption(
      {
        grid: { top: 18, right: 22, left: 36, bottom: 24 },
        xAxis: axis(75, 135),
        yAxis: axis(15, 55),
        tooltip: { ...tooltip, formatter: (e: any) => e.name + '\n' + e.value[2] + ' ' + props.unit },
        series: [
          {
            type: 'scatter',
            data: points,
            symbolSize: (v: number[]) => 10 + Math.sqrt(v[2] / max) * 28,
            itemStyle: { color, opacity: 0.76, borderWidth: 1, borderColor: color },
            label: {
              show: true,
              position: 'top',
              color: quiet,
              width: 90,
              formatter: (e: any) => e.name + ' ' + short(e.value[2]),
              overflow: 'truncate',
            },
            labelLayout: { hideOverlap: true },
          },
        ],
      },
      true,
    )
    return
  }
  const isBar = props.kind === 'bar'
  instance.setOption(
    {
      tooltip: { ...tooltip, formatter: '{b}\n{c} ' + props.unit },
      grid: { top: 15, bottom: 30, left: 12, right: 13, containLabel: true },
      xAxis: {
        type: 'category',
        boundaryGap: isBar,
        data: keys,
        axisLabel: {
          color: quiet,
          fontSize: 11,
          hideOverlap: true,
          formatter: (s: string) =>
            s.match(/^\d{4}-\d\d-\d\d$/) ? s.slice(5) : s.length > 9 ? s.slice(0, 8) + '…' : s,
        },
        axisLine: { lineStyle: { color: line } },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value',
        minInterval: props.unit === '元' || props.unit === '分钟' ? undefined : 1,
        splitNumber: 4,
        axisLabel: { color: quiet, fontSize: 10, formatter: short },
        splitLine: { lineStyle: { color: line } },
      },
      color: [color],
      series: [
        {
          type: isBar ? 'bar' : 'line',
          data: entries.map((e) => e[1]),
          smooth: 0.24,
          barMaxWidth: 48,
          symbolSize: 8,
          areaStyle: isBar ? undefined : { opacity: 0.1 },
          itemStyle: isBar ? { borderRadius: [5, 5, 0, 0] } : undefined,
        },
      ],
    },
    true,
  )
}
onMounted(() => {
  if (!host.value) return
  instance = charts.init(host.value)
  instance.on('click', (e) => {
    if (keys[e.dataIndex]) emit('pick', keys[e.dataIndex])
  })
  observer = new ResizeObserver(() => instance?.resize())
  observer.observe(host.value)
  plot()
})
watch(() => [props.kind, props.values, props.dark], plot, { deep: true, flush: 'post' })
onBeforeUnmount(() => {
  observer?.disconnect()
  instance?.dispose()
})
</script>
<template>
  <div class="report-plot">
    <div ref="host" class="report-graph"></div>
    <div v-if="unlocated" class="report-blank">记录中没有可定位的省市信息</div>
    <div v-else-if="empty" class="report-blank">所选范围内暂无记录</div>
    <small v-if="kind === 'map'"
      >区域分布示意 · 按城市或省会近似定位<span v-if="missing">，未定位 {{ missing }} {{ unit }}</span></small
    >
  </div>
</template>
<style scoped>
.report-plot {
  display: flex;
  flex-direction: column;
  position: relative;
  min-height: 145px;
  flex: 1;
  min-width: 0;
}
.report-graph {
  flex: 1;
  min-height: 145px;
  min-width: 0;
  overflow: hidden;
}
.report-blank {
  position: absolute;
  inset: 0 0 22px;
  display: grid;
  place-content: center;
  background: var(--paper);
  font-size: 13px;
  color: var(--muted);
}
.report-plot small {
  text-align: center;
  font-size: 11px;
  color: var(--muted);
}
</style>
