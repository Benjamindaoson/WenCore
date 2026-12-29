# 第2章 计算机如何存储和处理神经网络

> 研发样本提示：本章属于《动手学 AI Infra》研发测试书稿，用于验证 WenCore（文枢）的 WenDoc v1 文档模型与出版管线，不是用户正式书稿。书中代码均在真实环境运行核验，不预填任何未运行的实验数据。

在纸面上，神经网络是一组数学对象：矩阵、激活函数、损失与梯度。但在计算机里，它们最终只是**内存中的一段字节**加上**作用于这些字节的指令流**。理解这层"物理实现"，是理解一切 AI Infra 问题的起点：为什么显存会不够、为什么解码比预填充慢、为什么量化能加速、为什么算子融合有价值。本章不依赖任何 GPU 编程经验，只用 NumPy 与公开硬件规格，把"存储"与"处理"两条线索讲透。本书配套的最小 GPT 教学实现 MiniGPT（规划中的研发工件）的每一个权重矩阵，都按本章描述的方式存放；书稿工程 MiniInfra 目前为空目录，后续实战章节将在其中从零构建。

## 2.1 张量是一维内存上的多维视图

张量（tensor）在工程上的本质，是一块一维的数值缓冲区（buffer），加上两组元数据：**形状**（shape）与**步长**（strides）。形状描述每个维度的长度，步长描述"沿该维度前进一格，需要在缓冲区中跳过多少个元素"。多维索引只是这层元数据提供的视图，内存本身永远是一维的。

对一个形状为 $(d_0,d_1,\dots,d_{k-1})$、步长为 $(s_0,s_1,\dots,s_{k-1})$ 的张量，坐标 $(i_0,i_1,\dots,i_{k-1})$ 处元素在缓冲区中的偏移为：

$\mathrm{offset}(i_0,i_1,\dots,i_{k-1})=\sum_{j=0}^{k-1} i_j\,s_j$

对**行主序**（row-major，C 顺序）的连续张量，最后一个维度变化最快，步长由形状唯一决定：

$s_j=\prod_{t=j+1}^{k-1} d_t,\qquad s_{k-1}=1$

下面的代码用 NumPy 直接观察这些元数据。注意 NumPy 的 `strides` 以**字节**为单位，等于"元素步长 × 单元素字节数"（float32 为 4 字节）：

```
import numpy as np

a = np.arange(6, dtype=np.float32).reshape(2, 3)
print(a.shape)    # (2, 3)
print(a.strides)  # (12, 4)：行步长 3 个元素 = 12 字节，列步长 1 个元素 = 4 字节
print(a.ravel())  # [0. 1. 2. 3. 4. 5.]：按行主序展平即物理存储顺序
b = a.T           # 转置不搬运数据，只交换 shape 与 strides
print(b.shape, b.strides)               # (3, 2) (4, 12)
print(b.flags['C_CONTIGUOUS'])          # False：视图不再行主序连续
```

以 a 为例，行主序下各元素的坐标与偏移如下表（float32，每元素 4 字节）：

<table><tbody><tr><th><p>元素</p></th><th><p>坐标 (i, j)</p></th><th><p>元素偏移 i×3+j</p></th><th><p>字节偏移</p></th></tr><tr><td><p>---</p></td><td><p>---</p></td><td><p>---</p></td><td><p>---</p></td></tr><tr><td><p>a[0,0]</p></td><td><p>(0, 0)</p></td><td><p>0</p></td><td><p>0</p></td></tr><tr><td><p>a[0,1]</p></td><td><p>(0, 1)</p></td><td><p>1</p></td><td><p>4</p></td></tr><tr><td><p>a[0,2]</p></td><td><p>(0, 2)</p></td><td><p>2</p></td><td><p>8</p></td></tr><tr><td><p>a[1,0]</p></td><td><p>(1, 0)</p></td><td><p>3</p></td><td><p>12</p></td></tr><tr><td><p>a[1,1]</p></td><td><p>(1, 1)</p></td><td><p>4</p></td><td><p>16</p></td></tr><tr><td><p>a[1,2]</p></td><td><p>(1, 2)</p></td><td><p>5</p></td><td><p>20</p></td></tr></tbody></table>

这张表解释了深度学习中一个常见现象：**转置、切片、广播往往只是元数据操作**，不产生数据拷贝；而 `reshape` 在视图不连续时会被迫拷贝。MiniGPT 中注意力分数的转置、KV 缓存的拼接，其代价都要从"是否触发真实搬运"来判断，而不是从"形状变了没有"来判断。

## 2.2 行主序、列主序与访存局部性

行主序先存完一整行再换行；列主序（column-major，Fortran 顺序，MATLAB 与 Julia 的默认）先存完一整列再换列。同一个逻辑矩阵，两种顺序下的物理字节序列完全不同。对 $A\in\mathbb{R}^{m\times n}$，元素 $A_{ij}$ 的偏移分别是：

$\mathrm{offset}_{\text{row}}(i,j)=i\cdot n+j,\qquad \mathrm{offset}_{\text{col}}(i,j)=j\cdot m+i$

用 NumPy 验证"逻辑相同、物理不同"。`tobytes(order='A')` 按数组实际的内存顺序导出字节，是观察物理布局的可靠方式（默认的 C 顺序导出的是逻辑顺序，两者都会得到相同的逻辑序列）：

```
import numpy as np

a = np.arange(6, dtype=np.float32).reshape(2, 3)
c = np.asfortranarray(a)          # 强制列主序，发生真实拷贝
print(np.array_equal(a, c))       # True：逻辑值完全相同
print(a.ravel(order='K'))         # [0. 1. 2. 3. 4. 5.]：按物理顺序读 a
print(c.ravel(order='K'))         # [0. 3. 1. 4. 2. 5.]：按物理顺序读 c
print(a.tobytes(order='A') == c.tobytes(order='A'))  # False：物理字节不同
print(c.strides)                  # (4, 8)：列主序下行步长 4、列步长 8
```

为什么顺序重要？因为内存系统按**缓存行**（cache line，CPU 上通常 64 字节）批量搬运数据。按存储顺序连续访问时，一次搬运来的 16 个 float32 都会被用到；跨步访问时，搬来的一整行可能只用一个元素，其余带宽全部浪费。这就是**访存局部性**（locality）：它不改变计算量，却直接决定有效带宽。第 6 章将看到，GPU 上的合并访问（coalesced access）是同一原理的更严格版本——一个 warp 的 32 个线程最好恰好覆盖一段连续内存。

## 2.3 浮点格式：float32、float16 与 bfloat16

神经网络参数几乎总是浮点数。IEEE 754 风格的格式把一个字（word）划分为符号位 s、指数字段 e 与尾数字段 f。对正规数（normal number），其值为：

$x=(-1)^{s}\times 2^{\,e-b}\times\left(1+\frac{f}{2^{p}}\right)$

其中 p 是尾数位数，b 是指数偏置（bias），f 按无符号整数解释。指数全 0 时表示次正规数（subnormal），用于平滑下溢到 0 的过程。三种训练/推理常用格式的公开参数如下：

<table><tbody><tr><th><p>格式</p></th><th><p>总位宽</p></th><th><p>符号/指数/尾数</p></th><th><p>指数偏置</p></th><th><p>最大正规数</p></th><th><p>机器精度 ε=2^-p</p></th><th><p>每参数字节</p></th></tr><tr><td><p>---</p></td><td><p>---</p></td><td><p>---</p></td><td><p>---</p></td><td><p>---</p></td><td><p>---</p></td><td><p>---</p></td></tr><tr><td><p>float32</p></td><td><p>32</p></td><td><p>1 / 8 / 23</p></td><td><p>127</p></td><td><p>≈3.40×10^38</p></td><td><p>2^-23≈1.19×10^-7</p></td><td><p>4</p></td></tr><tr><td><p>float16</p></td><td><p>16</p></td><td><p>1 / 5 / 10</p></td><td><p>15</p></td><td><p>65504</p></td><td><p>2^-10≈9.77×10^-4</p></td><td><p>2</p></td></tr><tr><td><p>bfloat16</p></td><td><p>16</p></td><td><p>1 / 8 / 7</p></td><td><p>127</p></td><td><p>≈3.39×10^38</p></td><td><p>2^-7≈7.81×10^-3</p></td><td><p>2</p></td></tr></tbody></table>

机器精度 $\varepsilon=2^{-p}$ 刻画 1.0 附近可分辨的相对间隔：把小于半个间隔的增量加到 1.0 上会被舍入吸收。用 NumPy 可以直接验证（NumPy 原生不提供 bfloat16，PyTorch 以 `torch.bfloat16` 提供，其指数位与 float32 完全一致）：

```
import numpy as np

for dt in (np.float32, np.float16):
    info = np.finfo(dt)
    print(dt.__name__, info.bits, info.eps, info.max)
# float32 32 1.1920929e-07 3.4028235e+38
# float16 16 0.000977 6.55e+04（NumPy 2.3.5 的打印形式，即 65504）

x = np.float32(1.0) + np.float32(2**-24)
print(x == np.float32(1.0))  # True：2^-24 恰为 float32 半个 ulp，按偶数舍入被吸收
```

两种 16 位格式的取舍一目了然：**float16 尾数更长但指数范围窄**（最大 65504，梯度稍大即上溢，训练需要损失缩放，见第 18 章）；**bfloat16 牺牲尾数换取与 float32 相同的指数范围**，溢出风险小得多，代价是相对误差更粗。对推理而言，从 float32 换到任一 16 位格式，权重字节减半，意味着搬运权重的时间近似减半——这是量化（第 8 章）之前最直接的带宽杠杆。精度选择不是"越高越好"，而是范围、精度、字节数三者的工程权衡。

## 2.4 GPU 显存层次：HBM、L2、SMEM 与寄存器

GPU 的存储不是一块均质的"显存"，而是一个容量递减、速度递增的层次。以 NVIDIA A100 为例（以下容量与带宽为厂商公开规格；延迟为文献中常见的量级估计，非本机实测）：

<table><tbody><tr><th><p>层级</p></th><th><p>容量（A100 公开规格）</p></th><th><p>带宽量级</p></th><th><p>延迟量级（时钟周期，估计）</p></th><th><p>谁管理</p></th></tr><tr><td><p>---</p></td><td><p>---</p></td><td><p>---</p></td><td><p>---</p></td><td><p>---</p></td></tr><tr><td><p>HBM2e 全局显存</p></td><td><p>80 GB</p></td><td><p>≈2 TB/s（整卡）</p></td><td><p>数百周期</p></td><td><p>硬件 + 驱动</p></td></tr><tr><td><p>L2 缓存</p></td><td><p>40 MB（整卡共享）</p></td><td><p>片上，数 TB/s 量级</p></td><td><p>约 200 周期量级</p></td><td><p>硬件</p></td></tr><tr><td><p>L1 / 共享内存（SMEM）</p></td><td><p>每 SM 192 KB（合计，可配置）</p></td><td><p>每 SM 每周期百余字节，整卡聚合数十 TB/s 量级</p></td><td><p>约 30 周期量级</p></td><td><p>SMEM 可由程序员显式管理</p></td></tr><tr><td><p>寄存器</p></td><td><p>每 SM 256 KB 寄存器堆</p></td><td><p>最高，操作数直供</p></td><td><p>约 1 周期量级</p></td><td><p>编译器分配</p></td></tr></tbody></table>

三个关键事实值得记住。第一，**容量与带宽相差多个数量级**：HBM 以 GB 计、TB/s 级；SMEM 以 KB 计，但聚合带宽高一个数量级以上，延迟低一个数量级。第二，**SMEM 是程序员可控的缓存**：CUDA 内核可以显式把一块数据搬进共享内存反复使用，这是 tiling（第 11 章）与 FlashAttention（第 12 章）的物理基础。第三，**寄存器压力会限制占用率**：每个线程用太多寄存器，SM 上能同时驻留的 warp 就变少，延迟隐藏能力下降（第 10 章）。

由此得到内核优化的统一视角：**把数据复用从 HBM 搬到更近的层次**。一次 HBM 读取若能在 SMEM 或寄存器中被复用几十次，有效带宽就被放大了几十倍。算子融合（第 12 章）则是另一条路：干脆取消中间结果写回 HBM 的往返。第 5 章将深入这个层次的工程细节。

## 2.5 计算图与反向传播

框架把一次前向计算组织成**计算图**（computation graph）：节点是算子，边是张量数据依赖，整体是有向无环图。前向传播按拓扑序求值；训练时，反向模式自动微分（reverse-mode autodiff）按**逆拓扑序**传播伴随量（adjoint）$\partial L/\partial y$。其数学基础是链式法则：若 x 通过多条路径影响损失 L，则

$\frac{\partial L}{\partial x}=\sum_{i}\frac{\partial L}{\partial y_i}\,\frac{\partial y_i}{\partial x}$

以仿射变换 $y=Wx+b$ 为例（W 为 m×n 矩阵，x、y 为列向量，记 $g=\partial L/\partial y$）：

$\frac{\partial L}{\partial W}=g\,x^{\top},\qquad \frac{\partial L}{\partial x}=W^{\top}g,\qquad \frac{\partial L}{\partial b}=g$

注意反向传播的**存储含义**：计算 $g\,x^{\top}$ 需要前向时的 x，计算 ReLU 的梯度需要前向时的掩码。因此框架必须在前向时**缓存激活**（activation），反向用完才能释放——激活显存随批量与序列长度增长，这正是第 9 章显存预算与梯度检查点（用重算换空间）要解决的问题。计算图不是抽象装饰，它直接决定了"哪些字节必须活着"。

下面用 NumPy 实现一个两层小网络的前向与手动反向，并用中心差分做数值梯度对拍（这是第 25 章正确性验证方法的最小样例；代码已在 NumPy 2.3.5 真实运行）：

```
import numpy as np

rng = np.random.default_rng(0)
W = rng.standard_normal((3, 4)).astype(np.float32)
x = rng.standard_normal(4).astype(np.float32)
b = np.zeros(3, dtype=np.float32)

# 前向：缓存反向需要的中间量（z 与 x）
z = W @ x + b          # 仿射
y = np.maximum(z, 0)   # ReLU
L = y.sum()            # 标量损失

# 反向：逆拓扑序应用链式法则
g_y = np.ones_like(y)          # dL/dy
g_z = g_y * (z > 0)            # ReLU 导数：z>0 处为 1，否则 0
g_W = np.outer(g_z, x)         # dL/dW = g_z x^T
g_x = W.T @ g_z                # dL/dx = W^T g_z
g_b = g_z                      # dL/db

# 数值对拍：中心差分 (f(w+h)-f(w-h))/(2h)
h = np.float32(1e-3)
num = np.empty_like(W)
for i in range(W.shape[0]):
    for j in range(W.shape[1]):
        W[i, j] += h;    lp = np.maximum(W @ x + b, 0).sum()
        W[i, j] -= 2*h;  lm = np.maximum(W @ x + b, 0).sum()
        W[i, j] += h
        num[i, j] = (lp - lm) / (2*h)
print(np.abs(num - g_W).max() < 1e-2)  # True（本机实测最大绝对误差约 9.2e-5）
```

## 2.6 带宽瓶颈：roofline 视角

一个内核到底受算力限制还是受带宽限制？roofline 模型给出简洁判据。设内核需要 F 次浮点运算、从最慢存储层搬运 Q 字节，硬件峰值算力为 P（FLOPS）、带宽为 B（Byte/s），则执行时间下界为：

$t\ \ge\ \max\!\left(\frac{F}{P},\ \frac{Q}{B}\right)$

定义**算术强度**（arithmetic intensity）$I=F/Q$（单位 FLOP/Byte），可达算力不超过 $\min(P,\ I\cdot B)$；脊点 $I^{*}=P/B$ 是两种瓶颈的分界。以 A100 公开规格估算：float16 Tensor Core 稠密峰值约 312 TFLOPS，HBM 带宽约 2 TB/s，脊点约 156 FLOP/Byte。

看向量加法 C=A+B（float32，长度 N）：读 2N、写 N 个元素共 12N 字节，做 N 次加法，故

$I_{\text{add}}=\frac{N}{12N}=\frac{1}{12}\approx 0.083\ \text{FLOP/Byte}$

远低于脊点，是典型的**带宽受限**（memory-bound）内核：换更强的算力单元几乎无收益，减少搬运（融合、降精度）才有收益。再看 N×N 方阵乘（float16，理想复用下读写约 3N²×2 字节）：$F=2N^{3}$，故 $I\approx N/3$，N 达到数百即越过脊点，成为**计算受限**（compute-bound）内核。

但自回归解码的批量为 1 时，矩阵乘退化为矩阵-向量乘（GEMV）：$F=2N^{2}$，而权重矩阵仍需完整读入（约 2N² 字节），于是

$I_{\text{GEMV}}\approx\frac{2N^{2}}{2N^{2}}=1\ \text{FLOP/Byte}$

远低于脊点——**解码速度受限于权重读得多快，而非算得多快**。这一个公式解释了推理 infra 的许多设计：量化直接减少权重字节（第 8 章）、批处理把 GEMV 重新变回 GEMM 以摊薄权重读取（第 20 章）、投机解码一次前向验证多个 token（第 21 章）。下面的计时骨架可在任何装有 NumPy 的机器上运行，直观对比两类内核（耗时取决于具体机器，本书不预填结果）：

```
import time
import numpy as np

n = 4096
a = np.ones((n, n), dtype=np.float32)
b = np.ones((n, n), dtype=np.float32)

t0 = time.perf_counter()
c = a + b                      # 带宽受限：搬约 12n^2 字节，做 n^2 次加法
t1 = time.perf_counter()
print(f"add: {t1 - t0:.4f} s")

t0 = time.perf_counter()
c = a @ b                      # 计算受限：约 2n^3 次浮点运算
t1 = time.perf_counter()
print(f"matmul: {t1 - t0:.4f} s")
# 将耗时与本机峰值算力、内存带宽对照，即可估算两类内核的达成效率
```

## 2.7 小结与动手练习

本章把神经网络还原为字节与指令，核心结论如下：

<ul><li><p>张量 = 一维缓冲 + 形状 + 步长；行主序偏移为各维坐标与步长的内积，转置/切片常常只是元数据操作。</p></li><li><p>float32/float16/bfloat16 是范围、精度、字节数的三方权衡；16 位格式把权重搬运减半，是最直接的带宽杠杆。</p></li><li><p>GPU 存储层次（HBM→L2→SMEM→寄存器）容量递减、速度递增；内核优化的本质是把复用搬到更近的层次，或干脆取消往返。</p></li><li><p>计算图的前向缓存激活、反向逆拓扑传播；&quot;哪些字节必须活着&quot;由图结构决定。</p></li><li><p>roofline 用算术强度区分带宽受限与计算受限；批量为 1 的解码天然带宽受限，这是推理系统设计的出发点。</p></li></ul>

动手练习（全部可用本章工具完成，无需 GPU）：

<ol><li><p>推导形状 (2, 3, 4) 的 float32 行主序张量的步长（元素与字节两种单位），再用 NumPy 的 <code>strides</code> 验证。</p></li><li><p>用 <code>np.finfo</code> 对比 float16 与 float32 的 eps 与 max，解释为什么 float16 训练需要损失缩放而 bfloat16 通常不需要。</p></li><li><p>把 2.5 的代码扩展为两层 MLP（两个仿射层夹一个 ReLU），手动写出反向并用中心差分对拍；故意把某个梯度写错，观察对拍如何暴露错误。</p></li><li><p>预告第 7 章：用公式 M=2×L×H_kv×D×T×B 估算 32 层、32 个 KV 头、头维 128、上下文 4096、float16 的单序列 KV 缓存字节数（提示：结果恰为 2 GiB），并思考批量 32 时显存是否还装得下。</p></li></ol>

下一章将进入 Transformer 的数学结构：注意力如何把本章的矩阵乘、掩码与归一化组合成一个可训练的块，并给出 MiniGPT 的最小结构蓝图。

