// ozz_glue.cc: the small C++ layer between the game (web/js/anim_ozz.js) and the ozz-animation runtime
// (https://github.com/guillaumeblanc/ozz-animation, MIT). Compiled to WebAssembly by tools/ozz/build.sh and linked
// against the ozz libraries ozz_animation and ozz_base.
//
// One skeleton and a list of animations are shared by everybody. Every character owns an Instance: up to kMaxLayers
// sampling layers (each with its own SamplingJob::Context and SoA local-transform buffer, allocated on first use) and
// one output buffer of plain floats that JavaScript reads: per joint tx ty tz, qx qy qz qw, sx sy sz.
//
// Per update JavaScript fills the instance's parameter block (per layer: slot, animation, ratio, weight) and calls
// ozz_update(): every layer is sampled with ozz::animation::SamplingJob, more than one layer is blended with
// ozz::animation::BlendingJob, and the result is written to the output buffer.
#include <emscripten/emscripten.h>

#include <malloc.h>

#include <cstdint>
#include <cstring>
#include <new>

#include "ozz/animation/runtime/animation.h"
#include "ozz/animation/runtime/blending_job.h"
#include "ozz/animation/runtime/sampling_job.h"
#include "ozz/animation/runtime/skeleton.h"
#include "ozz/base/containers/vector.h"
#include "ozz/base/io/archive.h"
#include "ozz/base/io/stream.h"
#include "ozz/base/maths/simd_math.h"
#include "ozz/base/maths/soa_transform.h"
#include "ozz/base/memory/allocator.h"
#include "ozz/base/span.h"

namespace {

using ozz::animation::Animation;
using ozz::animation::BlendingJob;
using ozz::animation::SamplingJob;
using ozz::animation::Skeleton;
using ozz::math::SoaTransform;

enum { kMaxLayers = 4, kParamsPerLayer = 4, kFloatsPerJoint = 10 };

Skeleton* g_skeleton = nullptr;
ozz::vector<Animation*>* g_animations = nullptr;
int g_instances = 0;

struct Layer {
  SamplingJob::Context* context = nullptr;
  SoaTransform* locals = nullptr;
};

struct Instance {
  Layer layers[kMaxLayers];
  SoaTransform* blended = nullptr;                 // allocated on the first blend
  float* out = nullptr;                            // num_joints * kFloatsPerJoint
  float params[1 + kMaxLayers * kParamsPerLayer];  // [0]: weight of the rest pose, then per layer: slot, animation, ratio, weight
};

SoaTransform* AllocSoa(int _count) {
  return static_cast<SoaTransform*>(ozz::memory::default_allocator()->Allocate(sizeof(SoaTransform) * _count, alignof(SoaTransform)));
}

bool EnsureLayer(Instance* _inst, int _slot) {
  Layer& layer = _inst->layers[_slot];
  if (layer.context) return true;
  const int soa = g_skeleton->num_soa_joints();
  layer.context = ozz::New<SamplingJob::Context>(g_skeleton->num_joints());
  layer.locals = AllocSoa(soa);
  return layer.context && layer.locals;
}

// SoA (4 joints per element) to plain floats, 10 per joint
void WriteOut(const SoaTransform* _locals, float* _out) {
  const int joints = g_skeleton->num_joints(), soa = g_skeleton->num_soa_joints();
  for (int i = 0; i < soa; ++i) {
    const SoaTransform& t = _locals[i];
    float c[kFloatsPerJoint][4];
    ozz::math::StorePtrU(t.translation.x, c[0]);
    ozz::math::StorePtrU(t.translation.y, c[1]);
    ozz::math::StorePtrU(t.translation.z, c[2]);
    ozz::math::StorePtrU(t.rotation.x, c[3]);
    ozz::math::StorePtrU(t.rotation.y, c[4]);
    ozz::math::StorePtrU(t.rotation.z, c[5]);
    ozz::math::StorePtrU(t.rotation.w, c[6]);
    ozz::math::StorePtrU(t.scale.x, c[7]);
    ozz::math::StorePtrU(t.scale.y, c[8]);
    ozz::math::StorePtrU(t.scale.z, c[9]);
    const int n = (i * 4 + 4 <= joints) ? 4 : joints - i * 4;
    for (int k = 0; k < n; ++k) {
      float* o = _out + (i * 4 + k) * kFloatsPerJoint;
      for (int f = 0; f < kFloatsPerJoint; ++f) o[f] = c[f][k];
    }
  }
}

template <typename T>
T* LoadObject(const uint8_t* _data, int _size) {
  ozz::io::MemoryStream stream;
  if (stream.Write(_data, static_cast<size_t>(_size)) != static_cast<size_t>(_size)) return nullptr;
  stream.Seek(0, ozz::io::Stream::kSet);
  ozz::io::IArchive archive(&stream);
  if (!archive.TestTag<T>()) return nullptr;  // wrong object type or wrong ozz version
  T* object = ozz::New<T>();
  archive >> *object;
  return object;
}

}  // namespace

extern "C" {

// Loads the shared skeleton from an ozz archive. Returns the number of joints, or -1.
EMSCRIPTEN_KEEPALIVE int ozz_load_skeleton(const uint8_t* _data, int _size) {
  if (g_skeleton) return -1;
  g_skeleton = LoadObject<Skeleton>(_data, _size);
  if (!g_skeleton) return -1;
  if (!g_animations) g_animations = ozz::New<ozz::vector<Animation*>>();
  return g_skeleton->num_joints();
}

// Loads one shared animation from an ozz archive. Returns its index, or -1 (bad archive, or tracks do not match the skeleton).
EMSCRIPTEN_KEEPALIVE int ozz_load_animation(const uint8_t* _data, int _size) {
  if (!g_skeleton) return -1;
  Animation* animation = LoadObject<Animation>(_data, _size);
  if (!animation) return -1;
  if (animation->num_tracks() != g_skeleton->num_joints()) {
    ozz::Delete(animation);
    return -1;
  }
  g_animations->push_back(animation);
  return static_cast<int>(g_animations->size()) - 1;
}

EMSCRIPTEN_KEEPALIVE int ozz_num_joints() { return g_skeleton ? g_skeleton->num_joints() : 0; }
EMSCRIPTEN_KEEPALIVE const char* ozz_joint_name(int _joint) { return g_skeleton->joint_names()[_joint]; }
EMSCRIPTEN_KEEPALIVE int ozz_joint_parent(int _joint) { return g_skeleton->joint_parents()[_joint]; }
EMSCRIPTEN_KEEPALIVE float ozz_animation_duration(int _animation) { return (*g_animations)[_animation]->duration(); }
EMSCRIPTEN_KEEPALIVE const char* ozz_animation_name(int _animation) { return (*g_animations)[_animation]->name(); }
EMSCRIPTEN_KEEPALIVE int ozz_animation_bytes(int _animation) { return static_cast<int>((*g_animations)[_animation]->size()); }
EMSCRIPTEN_KEEPALIVE int ozz_instance_count() { return g_instances; }
// bytes in use on the WebAssembly heap (the memory report of the QA scripts takes differences of this)
EMSCRIPTEN_KEEPALIVE int ozz_heap_used() { return static_cast<int>(mallinfo().uordblks); }
// 1 when the ozz maths were compiled with SIMD (SSE2 intrinsics translated to WebAssembly SIMD), 0 for the scalar reference
EMSCRIPTEN_KEEPALIVE int ozz_simd() {
#if defined(OZZ_SIMD_SSEx)
  return 1;
#else
  return 0;
#endif
}

// A character: one sampling layer now, the others when a cross-fade first needs them.
EMSCRIPTEN_KEEPALIVE Instance* ozz_create() {
  if (!g_skeleton) return nullptr;
  Instance* inst = ozz::New<Instance>();
  if (!inst) return nullptr;
  const int floats = g_skeleton->num_joints() * kFloatsPerJoint;
  inst->out = static_cast<float*>(ozz::memory::default_allocator()->Allocate(sizeof(float) * floats, 16));
  std::memset(inst->params, 0, sizeof(inst->params));
  EnsureLayer(inst, 0);
  // start from the rest pose so that the buffer is valid before the first update
  WriteOut(g_skeleton->joint_rest_poses().data(), inst->out);
  ++g_instances;
  return inst;
}

EMSCRIPTEN_KEEPALIVE void ozz_destroy(Instance* _inst) {
  if (!_inst) return;
  for (Layer& layer : _inst->layers) {
    if (!layer.context) continue;
    ozz::Delete(layer.context);
    ozz::memory::default_allocator()->Deallocate(layer.locals);
  }
  if (_inst->blended) ozz::memory::default_allocator()->Deallocate(_inst->blended);
  ozz::memory::default_allocator()->Deallocate(_inst->out);
  ozz::Delete(_inst);
  --g_instances;
}

EMSCRIPTEN_KEEPALIVE float* ozz_params(Instance* _inst) { return _inst->params; }
EMSCRIPTEN_KEEPALIVE float* ozz_output(Instance* _inst) { return _inst->out; }

// Samples _layers layers (described in the parameter block) and writes the blended local transforms to the output buffer.
// Returns the number of layers used, or a negative number on a bad parameter or a failed job.
EMSCRIPTEN_KEEPALIVE int ozz_update(Instance* _inst, int _layers) {
  if (_layers < 1 || _layers > kMaxLayers) return -1;
  const int soa = g_skeleton->num_soa_joints();
  const int animations = static_cast<int>(g_animations->size());
  BlendingJob::Layer blend[kMaxLayers + 1];
  int used = 0;
  for (int i = 0; i < _layers; ++i) {
    const float* p = _inst->params + 1 + i * kParamsPerLayer;
    const int slot = static_cast<int>(p[0]), index = static_cast<int>(p[1]);
    if (slot < 0 || slot >= kMaxLayers || index < 0 || index >= animations) return -2;
    if (!EnsureLayer(_inst, slot)) return -3;
    Layer& layer = _inst->layers[slot];
    SamplingJob sampling;
    sampling.animation = (*g_animations)[index];
    sampling.context = layer.context;
    sampling.ratio = p[2];  // clamped to 0..1 by the job
    sampling.output = ozz::span<SoaTransform>(layer.locals, static_cast<size_t>(soa));
    if (!sampling.Run()) return -4;
    blend[used].transform = ozz::span<SoaTransform>(layer.locals, static_cast<size_t>(soa));
    blend[used].weight = p[3];
    ++used;
  }
  const float rest = _inst->params[0];
  if (used == 1 && rest <= 0.f) {  // nothing to blend: the usual case
    WriteOut(blend[0].transform.data(), _inst->out);
    return 1;
  }
  if (rest > 0.f) {  // the weights do not add up to one: the rest pose fills the gap
    blend[used].transform = g_skeleton->joint_rest_poses();
    blend[used].weight = rest;
    ++used;
  }
  if (!_inst->blended) _inst->blended = AllocSoa(soa);
  BlendingJob blending;
  blending.layers = ozz::span<const BlendingJob::Layer>(blend, static_cast<size_t>(used));
  blending.rest_pose = g_skeleton->joint_rest_poses();
  blending.output = ozz::span<SoaTransform>(_inst->blended, static_cast<size_t>(soa));
  if (!blending.Run()) return -5;
  WriteOut(_inst->blended, _inst->out);
  return used;
}

}  // extern "C"
