#ifndef LIFT_LAB_SYSTEMS_TRANSPORT_WORKER_POOL_HPP_
#define LIFT_LAB_SYSTEMS_TRANSPORT_WORKER_POOL_HPP_

#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <functional>
#include <iostream>
#include <mutex>
#include <thread>
#include <utility>
#include <vector>

namespace lift_lab::transport {

// Fixed number of threads over a bounded queue, so blocking request handlers
// never occupy the I/O threads and cannot pile up without limit.
class WorkerPool {
 public:
  using Job = std::function<void()>;

  WorkerPool(std::uint32_t thread_count, std::size_t max_queued) : max_queued_(max_queued) {
    threads_.reserve(thread_count);
    for (std::uint32_t idx = 0; idx < thread_count; ++idx) {
      threads_.emplace_back([this]() { run(); });
    }
  }

  ~WorkerPool() { shutdown(); }

  WorkerPool(const WorkerPool&) = delete;
  WorkerPool& operator=(const WorkerPool&) = delete;
  WorkerPool(WorkerPool&&) = delete;
  WorkerPool& operator=(WorkerPool&&) = delete;

  // False when the queue is full or the pool is shutting down.
  [[nodiscard]] bool submit(Job job) {
    {
      std::scoped_lock lock(mutex_);
      if (stopping_ || queue_.size() >= max_queued_) {
        return false;
      }
      queue_.push_back(std::move(job));
    }
    cv_.notify_one();
    return true;
  }

  // Discards jobs that have not started and joins every thread.
  void shutdown() {
    std::deque<Job> discarded;
    {
      std::scoped_lock lock(mutex_);
      stopping_ = true;
      discarded.swap(queue_);
    }
    cv_.notify_all();
    for (auto& thread : threads_) {
      if (thread.joinable()) {
        thread.join();
      }
    }
  }

 private:
  void run() {
    while (true) {
      Job job;
      {
        std::unique_lock lock(mutex_);
        cv_.wait(lock, [this]() { return stopping_ || !queue_.empty(); });
        if (stopping_) {
          return;
        }
        job = std::move(queue_.front());
        queue_.pop_front();
      }
      try {
        job();
      } catch (...) {
        // Jobs report their own failures; this only keeps the thread alive.
        std::cerr << "transport: worker job failed with an unhandled exception\n";
      }
    }
  }

  const std::size_t max_queued_;
  std::mutex mutex_;
  std::condition_variable cv_;
  std::deque<Job> queue_;
  bool stopping_ = false;
  std::vector<std::thread> threads_;
};

}  // namespace lift_lab::transport

#endif  // LIFT_LAB_SYSTEMS_TRANSPORT_WORKER_POOL_HPP_
